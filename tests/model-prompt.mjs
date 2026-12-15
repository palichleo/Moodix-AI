import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { CAPABLE, RAILS } from '../lib/model-wording.mjs';
import { ModelChoices } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { adaptTools } from '../lib/model-prompt.mjs';
import { filmToolFor } from '../lib/film-tool.mjs';
import { check } from '../lib/model-guard.mjs';
import { cloudId, localEntries } from '../lib/model-table.mjs';

/**
 * (0.6.672-0.6.673, cloud-moteur, étapes 3 et 4) Moodix AI adaptatif et le garde-fou.
 * - Celui qui n'a rien choisi et aucun compte qui crée reçoit ses outils au caractère près (avant / après).
 * - Changer le modèle par défaut d'un usage change ce que le modèle de chat reçoit : le nom, ce que le modèle prend
 *   et ce qu'il ne prend pas.
 * - Une demande qui contient une entrée que le modèle ne prend pas n'est jamais proposée avec lui.
 */
const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url));
async function shippedWorkflows() {
  const list = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort())
    list.push({ ...JSON.parse(await readFile(join(shipped, file), 'utf8')), ready: true, builtin: true });
  return list;
}
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-model-prompt-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
};
const CONTEXTS = {
  generic: undefined,
  fresh: { images: 0, resources: [], takes: [], outputs: [] },
  rich: { images: 1, resources: [], takes: [{ take: 1, mediaType: 'image' }], outputs: [] },
};

/** Seedance 2.0 Mini tel que l'adaptateur d'OpenRouter le rend de son catalogue (début, fin ; pas de références). */
const SEEDANCE = {
  account: 'openrouter',
  providerModel: 'bytedance/seedance-2.0-mini',
  name: 'ByteDance: Seedance 2.0 Mini',
  media: 'video',
  description: 'Seedance 2.0 Mini is a video generation model from ByteDance.',
  realPeople: false,
  sound: true,
  limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.'],
  uses: {
    create_video: {
      roles: { start_image: 1, end_image: 1 },
      media: { start_image: ['image'], end_image: ['image'] },
      apart: [],
      needs: [],
      fromComputer: { video: false, audio: false },
      durations: { min: 4, max: 15, list: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
      formats: ['16:9', '9:16', '1:1'],
    },
  },
  price: null,
};
/** Un service des créations cloud pour les tests : un compte qui crée, ces modèles-là. */
const cloudOf = models => ({
  creating: async () => true,
  models: async () => models,
  priceAll: async entries => entries.forEach(entry => Object.assign(entry, { priceFrom: 0.38 })),
});

test('rien de choisi, aucun compte qui crée : les outils ne changent pas d’un caractère', async t => {
  const workflows = await shippedWorkflows(),
    catalog = new ToolCatalog({ list: async () => workflows }),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices });
  for (const wording of [RAILS, CAPABLE])
    for (const [name, available] of Object.entries(CONTEXTS)) {
      const before = await catalog.definitions(available, { wording }),
        kept = structuredClone(before);
      const after = await director.adapt(before, { available, capable: wording === CAPABLE });
      assert.equal(after, before, `${wording} ${name}: le même tableau`);
      assert.deepEqual(after, kept, `${wording} ${name}: au caractère près`);
      // La table seule (sans le raccourci du directeur), sans choix ni cloud : rien non plus.
      const again = structuredClone(kept);
      adaptTools(again, {
        entries: localEntries(workflows),
        defaults: {},
        words: {},
        available,
        capable: wording === CAPABLE,
      });
      assert.deepEqual(again, kept, `${wording} ${name}: adaptTools sans choix`);
    }
});

test('changer le modèle par défaut change ce que le modèle de chat reçoit', async t => {
  const workflows = await shippedWorkflows(),
    catalog = new ToolCatalog({ list: async () => workflows }),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    id = name => workflows.find(item => item.name === name).id;
  const video = async wording => {
    const tools = await director.adapt(await catalog.definitions(undefined, { wording }), {
      capable: wording === CAPABLE,
    });
    return tools.find(tool => tool.function.name === 'create_video').function.description;
  };
  const plain = await video(CAPABLE);
  assert.doesNotMatch(plain, /Default for/);
  await choices.setDefault('video', id('pi H3'));
  const pi = await video(CAPABLE);
  assert.match(pi, /Default for a video from a description: pi H3; it takes a start image, an end image; /);
  assert.match(pi, /does not take reference images; 5\.2 to 14\.4 seconds\./);
  await choices.setDefault('video', id('MiniMax H3 Omni'));
  const minimax = await video(CAPABLE);
  assert.match(minimax, /Default for a video from a description: MiniMax H3 Omni; it takes reference images \(up/);
  assert.match(minimax, /does not take a start image, an end image/);
  assert.doesNotMatch(minimax, /Default for a video from a description: pi H3/);
  // Le modèle local (rails) le reçoit aussi, en une ligne : il en a besoin pour ne pas proposer à l'aveugle.
  assert.match(await video(RAILS), /Default for a video from a description: MiniMax H3 Omni/);
  // Rendu à Moodix : de nouveau au caractère près.
  await choices.setDefault('video', null);
  assert.equal(await video(CAPABLE), plain);
});

test('(0.6.943) la longueur d’un clip dite au modèle de chat est celle du modèle choisi par défaut, local ou CLOUD', async t => {
  const workflows = await shippedWorkflows(),
    catalog = new ToolCatalog({ list: async () => workflows }),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices, cloud: cloudOf([SEEDANCE]) }),
    id = name => workflows.find(item => item.name === name).id,
    told = async wording => {
      const tools = await director.adapt(await catalog.definitions(undefined, { wording }), { capable: wording === CAPABLE });
      return {
        duration: tools.find(tool => tool.function.name === 'create_video').function.parameters.properties.duration.description,
        film: /\((more than [^)]*)\)/.exec(filmToolFor({ clips: tools.clips }).function.description)[1],
      };
    };
  await choices.setAdded(cloudId(SEEDANCE.name), true);
  const own = await told(CAPABLE);
  assert.match(own.duration, /One clip is 10\.04 seconds at most here with LTX 2\.5, the model used when the user names none \(14\.38 with/);
  // pi H3 choisi : 14 s tiennent dans un clip, qui part avec lui (ModelDirector.steer).
  await choices.setDefault('video', id('pi H3'));
  const pi = await told(CAPABLE);
  assert.match(
    pi.duration,
    /One clip is 14\.38 seconds at most here with pi H3, the model used when the user names none \(10\.04 with LTX 2\.5, 5\.06 with Wan 2\.2\); up to 2 seconds more/,
  );
  assert.doesNotMatch(pi.duration, /with LTX 2\.5, the model used/);
  for (const wording of [RAILS, CAPABLE]) assert.equal((await told(wording)).film, 'more than 16 seconds in all');
  // Le modèle local ne lit pas de longueur dans create_video : son texte ne change pas.
  assert.doesNotMatch((await told(RAILS)).duration, /One clip/);
  // Un modèle CLOUD par défaut : la sienne, d'après son catalogue.
  await choices.setDefault('video', cloudId(SEEDANCE.name));
  const cloud = await told(CAPABLE);
  assert.match(cloud.duration, /One clip is 15 seconds at most here with Seedance 2\.0 Mini, the model used .* \(14\.38 with MiniMax H3 Omni or pi H3, 10\.04 with/);
  assert.equal(cloud.film, 'more than 17 seconds in all');
  // Rendu à Moodix : comme avant.
  await choices.setDefault('video', null);
  assert.deepEqual(await told(CAPABLE), own);
});

test('« Quand il le choisit » réécrit est ce que Moodix AI lit, à la place du texte d’origine', async t => {
  const workflows = await shippedWorkflows(),
    catalog = new ToolCatalog({ list: async () => workflows }),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    krea = workflows.find(item => item.name === 'Krea 2');
  await choices.setWords(krea.id, 'Pour les photos réalistes de produits.');
  for (const wording of [RAILS, CAPABLE]) {
    const tools = await director.adapt(await catalog.definitions(undefined, { wording }), {
      capable: wording === CAPABLE,
    });
    const text = tools.find(tool => tool.function.name === 'create_image').function.description;
    assert.match(text, /Krea 2\. Pour les photos réalistes de produits\. \(/);
    assert.ok(!text.includes(krea.description), wording);
  }
});

test('un modèle CLOUD par défaut : son nom, CLOUD, son prix, ce qu’il prend et ne prend pas', async t => {
  const workflows = await shippedWorkflows(),
    catalog = new ToolCatalog({ list: async () => workflows }),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices, cloud: cloudOf([SEEDANCE]) });
  const seedance = cloudId(SEEDANCE.name);
  await choices.setAdded(seedance, true);
  await choices.setDefault('video', seedance);
  const tools = await director.adapt(await catalog.definitions(undefined, { wording: CAPABLE }), { capable: true }),
    fn = tools.find(tool => tool.function.name === 'create_video').function;
  const text = fn.description;
  assert.match(text, /Default for a video from a description: Seedance 2\.0 Mini \(CLOUD, paid, from 0\.38 \$/);
  assert.ok(text.includes('it takes a start image, an end image; does not take reference images, photos of real'));
  assert.ok(text.includes('; 4 to 15 seconds.'));
  assert.ok(text.includes('\n- Seedance 2.0 Mini (CLOUD, paid, from 0.38 $: the user agrees to its price before anything'));
  assert.ok(fn.parameters.properties.workflow.enum.includes('Seedance 2.0 Mini'));
  assert.ok(fn.parameters.properties.workflow.enum.includes('LTX 2.5'));
  // Non proposé à Moodix AI : il disparaît de ce que le modèle de chat lit.
  await choices.setOffered(seedance, false);
  await choices.setDefault('video', null);
  const off = await director.adapt(await catalog.definitions(undefined, { wording: CAPABLE }), { capable: true });
  assert.doesNotMatch(off.find(tool => tool.function.name === 'create_video').function.description, /Seedance/);
});

test('sans modèle local (pas de carte graphique), l’outil d’une vidéo vient des modèles CLOUD', async t => {
  const choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => [] }, choices, cloud: cloudOf([SEEDANCE]) });
  await choices.setAdded(cloudId(SEEDANCE.name), true);
  const catalog = new ToolCatalog({ list: async () => [] });
  for (const capable of [false, true]) {
    const made = await catalog.definitions(CONTEXTS.rich, { wording: capable ? CAPABLE : RAILS });
    const tools = await director.adapt(made, {
      available: CONTEXTS.rich,
      capable,
    });
    const fn = tools.find(tool => tool.function.name === 'create_video')?.function;
    assert.ok(fn, 'un outil create_video');
    assert.deepEqual(Object.keys(fn.parameters.properties).sort(), [
      'duration',
      'end_image',
      'format',
      'intention',
      'prompt',
      'start_image',
      'workflow',
    ]);
    assert.equal(fn.parameters.properties.duration.maximum, 15);
    assert.deepEqual(fn.parameters.properties.workflow.enum, ['Seedance 2.0 Mini']);
    assert.equal(tools.some(tool => tool.function.name === 'create_image'), false);
  }
});

test('le garde-fou : ce qu’un modèle ne prend pas est dit, entrée par entrée', () => {
  const [ltx] = localEntries([]),
    seedance = {
      ...SEEDANCE,
      name: 'Seedance 2.0 Mini',
      where: 'cloud',
      uses: SEEDANCE.uses,
    };
  assert.equal(ltx, undefined);
  assert.equal(check(seedance, 'create_video', { start_image: [{ media: 'image' }] }).ok, true);
  const references = check(seedance, 'create_video', { reference: [{ media: 'image' }, { media: 'image' }] });
  assert.equal(references.ok, false);
  assert.equal(references.said, 'Seedance 2.0 Mini ne prend pas des sujets');
  const two = check(seedance, 'create_video', { start_image: [{ media: 'image' }, { media: 'image' }] });
  assert.match(two.said, /prend une image de début au plus, pas 2/);
  const minimax = {
    name: 'MiniMax H3',
    where: 'local',
    uses: {
      create_video: {
        roles: { reference: 3, start_image: 1 },
        apart: [['reference'], ['start_image', 'end_image']],
        needs: [],
      },
    },
  };
  const apart = check(minimax, 'create_video', { reference: [{ media: 'image' }], start_image: [{ media: 'image' }] });
  assert.equal(apart.said, 'MiniMax H3 ne prend pas des sujets avec une image de début');
});

test('Moodix AI ne propose un modèle CLOUD de lui-même que si aucun modèle local ne sait faire la demande', async t => {
  const workflows = await shippedWorkflows(),
    choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices, cloud: cloudOf([SEEDANCE]) }),
    seedance = cloudId(SEEDANCE.name),
    ltx = workflows.find(item => item.name === 'LTX 2.5').id;
  await choices.setAdded(seedance, true);
  // Un modèle local sait faire : le routage d'avant (LTX 2.5), jamais le payant.
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x', start_image: { image: 0 } } }), null);
  // Nommé par l'utilisateur : la proposition CLOUD.
  const named = await director.steer({ verb: 'create_video', args: { prompt: 'x', workflow: 'Seedance 2.0 Mini' } });
  assert.equal(named.cloud.id, seedance);
  assert.equal(named.args.workflow, undefined);
  // Défaut de l'usage : la proposition CLOUD aussi.
  await choices.setDefault('video', seedance);
  assert.equal((await director.steer({ verb: 'create_video', args: { prompt: 'x' } })).cloud.id, seedance);
  // Le garde-fou : Seedance ne prend pas de sujet ; jamais proposé avec lui, LTX 2.5 le prend, et la carte le dit.
  const guarded = await director.steer({ verb: 'create_video', args: { prompt: 'x', reference: [{ image: 0 }] } });
  assert.equal(guarded.cloud, undefined);
  assert.equal(guarded.args.workflow, ltx);
  assert.equal(guarded.notes[0], 'Seedance 2.0 Mini ne prend pas des sujets : la proposition passe par LTX 2.5.');
});

test('sans carte graphique : le modèle CLOUD qui sait faire, ou rien et pourquoi', async t => {
  const choices = new ModelChoices(await folder(t)),
    director = new ModelDirector({ workflows: { list: async () => [] }, choices, cloud: cloudOf([SEEDANCE]) });
  await choices.setAdded(cloudId(SEEDANCE.name), true);
  const plain = await director.steer({ verb: 'create_video', args: { prompt: 'x' } });
  assert.equal(plain.cloud.name, 'Seedance 2.0 Mini');
  assert.equal(
    plain.notes[0],
    'Aucun modèle de cet ordinateur ne le fait : la proposition passe par Seedance 2.0 Mini (CLOUD).',
  );
  // Nommé avec ce qu'il ne prend pas, et aucun autre modèle : rien n'est proposé, et Moodix dit pourquoi.
  await assert.rejects(
    director.steer({
      verb: 'create_video',
      args: { prompt: 'x', workflow: 'Seedance 2.0 Mini', reference: [{ image: 0 }] },
    }),
    error =>
      error.status === 400 &&
      error.message.startsWith(
        'Seedance 2.0 Mini ne prend pas des sujets, et aucun autre modèle prêt ne le fait avec ce qui est donné : rien',
      ),
  );
  // Sans compte qui crée (aucun modèle cloud) : rien ne change, le routage d'avant répond.
  const quiet = new ModelDirector({ workflows: { list: async () => [] }, choices: new ModelChoices(await folder(t)) });
  assert.equal(await quiet.steer({ verb: 'create_video', args: { prompt: 'x' } }), null);
});
