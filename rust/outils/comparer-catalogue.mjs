// Compare le catalogue des workflows de l'ancien serveur (lib/native-workflows.mjs) et de moodix-models, au caractère
// près : le travail que le moteur Python reçoit, la vérification d'un workflow, le schéma de l'outil lu par le modèle,
// les réglages modifiables, l'empreinte et la liste du catalogue. Sur chaque workflow livré et des variantes (formats,
// étapes, entrées, changements de l'utilisateur, LoRA, réglages laissés à l'assistant, refus). Rien ne se lance.
//
//   node rust/outils/comparer-catalogue.mjs <programme> <dossier de travail>
//
// <programme> : rust/target/…/examples/comparer_catalogue(.exe) (cargo build -p moodix-models --example comparer_catalogue).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, travail] = process.argv.slice(2);
const racine = resolve(import.meta.dirname, '..', '..');
const lib = name => pathToFileURL(join(racine, 'lib', name)).href;
const {
  validateNativeWorkflow,
  resolveNativeWorkflow,
  workflowSchema,
  editableParameters,
  workflowFingerprint,
  ownSettings,
  unreadParameters,
  changedParts,
  NativeWorkflowCatalog,
} = await import(lib('native-workflows.mjs'));
const { family } = await import(lib('families.mjs'));

const faux = process.platform === 'win32' ? 'C:\\faux' : '/faux';
mkdirSync(travail, { recursive: true });
const entrees = join(travail, 'entrees');
mkdirSync(entrees, { recursive: true });
const fichierEntree = nom => {
  const chemin = join(entrees, nom);
  writeFileSync(chemin, 'x');
  return chemin;
};

// Le faux registre : chaque identifiant a son chemin, sauf ceux dits absents ; un composant non fixé, celui du dossier.
const registre = absents => ({
  async resolve(id, { kind }) {
    if (absents.includes(id)) throw Object.assign(new Error(`Asset ${id} not found`), { status: 400 });
    return { id, path: join(faux, kind, id), kind };
  },
  async pick(role) {
    return { path: join(faux, 'auto', role), automatic: true };
  },
});

const livres = readdirSync(join(racine, 'runner', 'workflows'))
  .filter(nom => nom.endsWith('.json'))
  .sort()
  .map(nom => JSON.parse(readFileSync(join(racine, 'runner', 'workflows', nom), 'utf8')));

const cas = [];
const ajouter = (nom, genre, donnees) => cas.push({ nom, genre, ...donnees });
const copie = valeur => JSON.parse(JSON.stringify(valeur));

/** Une valeur permise d'un réglage (`haut` : la plus haute, sinon la plus basse). */
function valeur(spec, haut = false) {
  if (spec.choices?.length) return haut ? spec.choices.at(-1) : spec.choices[0];
  if (spec.type === 'string') return haut ? 'Un renard roux dans la neige, au lever du jour' : 'Un chat';
  if (spec.type === 'boolean') return haut;
  const bas = spec.min ?? 0,
    plus = spec.max ?? bas + 10;
  let n = haut ? plus : bas;
  if (spec.exclusiveMin && n === spec.min) n = haut ? plus : (bas + plus) / 2;
  if (spec.multipleOf) n = Math.floor(n / spec.multipleOf) * spec.multipleOf;
  return spec.type === 'integer' ? Math.round(n) : n;
}

function variantes(source) {
  const sortie = [{ nom: 'livré', workflow: source }];
  const pipeline = family(source.pipeline);
  // Chaque réglage « Fixe » laissé à l'assistant, sans défaut : ce qui en tient lieu.
  const assistant = copie(source);
  for (const [nom, politique] of Object.entries(assistant.parameters))
    if (politique.policy === 'fixed') assistant.parameters[nom] = { policy: 'model' };
  sortie.push({ nom: 'assistant', workflow: assistant });
  // Avec un défaut et des bornes resserrées.
  const resserre = copie(source);
  for (const [nom, politique] of Object.entries(resserre.parameters)) {
    const spec = pipeline.parameters[nom];
    if (politique.policy === 'fixed' && ['integer', 'number'].includes(spec.type) && spec.min !== undefined)
      resserre.parameters[nom] = { ...politique, min: spec.min, max: politique.value };
  }
  sortie.push({ nom: 'resserré', workflow: resserre });
  if (pipeline.loras?.max) {
    const avecLoras = copie(source);
    avecLoras.loras = [
      ...avecLoras.loras,
      { id: 'style', asset: 'style', description: 'Un style', enabled: { policy: 'model' }, strength: { policy: 'model', min: -1, max: 2 } },
      { id: 'grain', asset: 'grain', description: '', enabled: { policy: 'fixed', value: true }, strength: { policy: 'fixed', value: 0.75 } },
      { id: 'eteint', asset: 'eteint', description: 'Éteint', enabled: { policy: 'off' }, strength: { policy: 'fixed', value: 1.0 } },
    ].slice(0, pipeline.loras.max);
    sortie.push({ nom: 'loras', workflow: avecLoras });
  }
  const inactif = copie(source);
  inactif.enabled = false;
  sortie.push({ nom: 'inactif', workflow: inactif });
  return sortie;
}

function arguments_(workflow, haut = false) {
  const pipeline = family(workflow.pipeline),
    args = {};
  for (const [nom, politique] of Object.entries(workflow.parameters))
    if (politique.policy === 'model') args[nom] = valeur({ ...pipeline.parameters[nom], ...politique }, haut);
  if (workflow.mediaType === 'video') args.intention = 'Une vidéo de démonstration';
  return args;
}

const options = { seed: 1234567, jobId: 'travail-1' };
for (const source of livres) {
  ajouter(`${source.id} · vérifié`, 'verifier', { workflow: source });
  ajouter(`${source.id} · empreinte`, 'empreinte', { workflow: { ...source, ready: true, builtin: true } });
  for (const { nom, workflow } of variantes(source)) {
    const etiquette = `${source.id} · ${nom}`;
    ajouter(`${etiquette} · vérifié`, 'verifier', { workflow });
    ajouter(`${etiquette} · propres`, 'propres', { workflow });
    let fait;
    try {
      fait = ownSettings(validateNativeWorkflow(workflow));
    } catch {
      fait = workflow;
    }
    ajouter(`${etiquette} · schéma`, 'schema', { workflow: fait });
    ajouter(`${etiquette} · changé`, 'changees', { workflow: source, autre: fait });
    const pipeline = family(workflow.pipeline);
    const base = arguments_(fait);
    const travaux = [
      ['minimal', base, options],
      ['haut', arguments_(fait, true), options],
      ['à la main', base, { ...options, byHand: true }],
      ['inconnu', { ...base, module: 'os' }, options],
    ];
    for (const format of ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'])
      travaux.push([`format ${format}`, base, { ...options, aspect: { format } }]);
    travaux.push(['panorama', base, { ...options, aspect: { width: 3000, height: 1000 } }]);
    travaux.push(['taille d’image', base, { ...options, aspect: { width: 1280, height: 800 } }]);
    if (fait.parameters.stage)
      for (const etape of pipeline.parameters.stage.choices ?? [])
        travaux.push([`étape ${etape}`, { ...base, ...(fait.parameters.stage.policy === 'model' ? { stage: etape } : {}) }, options]);
    // Les changements de l'utilisateur : chaque réglage modifiable à sa plus petite et à sa plus grande valeur, puis
    // au-delà.
    let modifiables = [];
    try {
      const requisesIci = fait.references.filter(place => place.required);
      const job = await resolveNativeWorkflow(
        fait,
        { ...base, ...(requisesIci.length ? { references: requisesIci.map((place, rang) => ({ input: place.id, resource_id: `2222222${rang}-1111-4111-8111-111111111111` })) } : {}) },
        registre([]),
        { ...options, byHand: true, allowPendingReferences: true },
      );
      modifiables = editableParameters(validateNativeWorkflow(fait), job.parameters);
      ajouter(`${etiquette} · modifiables`, 'modifiables', { workflow: fait, parametres: job.parameters });
    } catch {}
    for (const item of modifiables) {
      travaux.push([`change ${item.key} bas`, base, { ...options, overrides: { [item.key]: valeur(item) } }]);
      travaux.push([`change ${item.key} haut`, base, { ...options, overrides: { [item.key]: valeur(item, true) } }]);
      if (typeof item.max === 'number')
        travaux.push([`change ${item.key} trop`, base, { ...options, overrides: { [item.key]: item.max + 1 } }]);
    }
    // Les entrées : chaque place seule, puis toutes.
    const toutes = [],
      images = {};
    for (const [rang, place] of fait.references.entries()) {
      const video = pipeline.roles[place.role]?.media === 'video';
      const entree = { input: place.id, resource_id: `1111111${rang}-1111-4111-8111-111111111111` };
      const chemin = fichierEntree(`${source.id}-${place.id}${video ? '.mp4' : '.png'}`);
      images[place.id] = chemin;
      toutes.push(entree);
      travaux.push([`entrée ${place.id}`, { ...base, references: [entree] }, { ...options, referenceImages: { [place.id]: chemin } }]);
      if (place.role === 'source_video') {
        travaux.push([`continuation 1280×720`, { ...base, references: [entree] }, { ...options, referenceImages: { [place.id]: chemin }, sourceSize: { width: 1280, height: 720 } }]);
        travaux.push([`continuation 333×333`, { ...base, references: [entree] }, { ...options, referenceImages: { [place.id]: chemin }, sourceSize: { width: 333, height: 333 } }]);
      }
    }
    if (toutes.length) {
      travaux.push(['toutes les entrées', { ...base, references: toutes }, { ...options, referenceImages: images }]);
      travaux.push(['entrées à venir', { ...base, references: toutes }, { ...options, allowPendingReferences: true }]);
    }
    for (const lora of fait.loras) {
      travaux.push([`lora ${lora.id} allumé`, { ...base, loras: { [lora.id]: { enabled: true, strength: 0.5 } } }, options]);
      travaux.push([`lora ${lora.id} éteint`, { ...base, loras: { [lora.id]: { enabled: false } } }, options]);
    }
    for (const [role, politique] of Object.entries(fait.components)) {
      travaux.push([`absent ${role}`, base, { ...options, absents: [politique.asset ?? politique.choices?.[0]] }]);
      if (politique.policy === 'fixed') travaux.push([`choix ${role}`, { ...base, components: { [role]: 'autre' } }, options]);
    }
    // Les entrées requises, données à chaque cas qui n'en donne pas (le cas « sans entrée » garde leur refus).
    const requises = toutes.filter(entree => fait.references.find(place => place.id === entree.input)?.required);
    const leurs = Object.fromEntries(requises.map(entree => [entree.input, images[entree.input]]));
    ajouter(`${etiquette} · sans entrée`, 'travail', { workflow: fait, arguments: base, options });
    for (const [suffixe, args, opts] of travaux) {
      const completes = args.references || !requises.length ? args : { ...args, references: requises };
      const avec = args.references || !requises.length ? opts : { ...opts, referenceImages: { ...leurs, ...opts.referenceImages } };
      ajouter(`${etiquette} · ${suffixe}`, 'travail', { workflow: fait, arguments: completes, options: avec });
    }
    let valide = true;
    try {
      validateNativeWorkflow(fait);
    } catch {
      valide = false;
    }
    for (const [suffixe, refs] of valide ? [['sans entrée', []], ['première entrée', toutes.slice(0, 1)]] : [])
      ajouter(`${etiquette} · non lus ${suffixe}`, 'non-lus', { workflow: fait, entrees: refs });
  }
}

// Ce que l'ancien code rend pour chaque cas : le JSON exact, ou le message de son refus.
async function ancien(un) {
  try {
    switch (un.genre) {
      case 'verifier':
        return JSON.stringify(validateNativeWorkflow(un.workflow));
      case 'propres':
        return JSON.stringify(ownSettings(validateNativeWorkflow(un.workflow)));
      case 'empreinte':
        return workflowFingerprint(un.workflow);
      case 'schema':
        return JSON.stringify(workflowSchema(validateNativeWorkflow(un.workflow)));
      case 'changees':
        return JSON.stringify(changedParts(un.workflow, un.autre));
      case 'modifiables':
        return JSON.stringify(editableParameters(validateNativeWorkflow(un.workflow), un.parametres));
      case 'non-lus':
        return JSON.stringify(Object.entries(unreadParameters(un.workflow, un.entrees)));
      case 'travail': {
        const { absents = [], ...options } = un.options;
        return JSON.stringify(await resolveNativeWorkflow(un.workflow, un.arguments, registre(absents), options));
      }
    }
  } catch (error) {
    return 'REFUS ' + error.message;
  }
}

// La liste du catalogue : les workflows livrés, un dossier de l'utilisateur vide, la machine prête ou non.
const vide = join(travail, 'utilisateur');
rmSync(vide, { recursive: true, force: true });
mkdirSync(vide, { recursive: true });
const capacites = Object.fromEntries(livres.map((w, rang) => [w.pipeline, rang % 3 === 0 ? true : rang % 3 === 1 ? { ready: true } : { ready: false, hardware: true, reason: family(w.pipeline).label + ' demande une carte graphique NVIDIA.' }]));
const catalogue = new NativeWorkflowCatalog(vide, { assets: registre(['inconnu']), builtin: join(racine, 'runner', 'workflows'), capabilities: capacites });
const listeAncienne = JSON.stringify(await catalogue.list());

const resultats = [];
for (const un of cas) resultats.push(await ancien(un));
writeFileSync(join(travail, 'cas.json'), JSON.stringify({ faux, utilisateur: vide, capacites, cas }));
const nouveaux = execFileSync(programme, [join(travail, 'cas.json')], { maxBuffer: 1 << 30, encoding: 'utf8' }).split('\n');
let pareils = 0;
const ecarts = [];
for (const [rang, un] of cas.entries()) {
  if (nouveaux[rang] === resultats[rang]) pareils++;
  else ecarts.push({ nom: un.nom, ancien: resultats[rang], nouveau: nouveaux[rang] });
}
const listeNouvelle = nouveaux[cas.length];
const parGenre = {};
for (const [rang, un] of cas.entries()) {
  parGenre[un.genre] ??= [0, 0];
  parGenre[un.genre][1]++;
  if (nouveaux[rang] === resultats[rang]) parGenre[un.genre][0]++;
}
const refus = resultats.filter(r => r.startsWith('REFUS ')).length;
const travauxFaits = cas.filter((un, rang) => un.genre === 'travail' && !resultats[rang].startsWith('REFUS ')).length;
console.log(`${pareils} / ${cas.length} cas identiques au caractère près (dont ${refus} refus de l'ancien code, et ${travauxFaits} travaux faits)`);
for (const [genre, [bons, tous]] of Object.entries(parGenre)) console.log(`  ${genre} : ${bons} / ${tous}`);
console.log(`liste du catalogue (${livres.length} workflows) : ${listeNouvelle === listeAncienne ? 'identique' : 'DIFFÉRENTE'}`);
if (listeNouvelle !== listeAncienne) writeFileSync(join(travail, 'liste.json'), JSON.stringify({ ancienne: JSON.parse(listeAncienne), nouvelle: listeNouvelle }, null, 2));
writeFileSync(join(travail, 'ecarts.json'), JSON.stringify(ecarts, null, 2));
writeFileSync(join(travail, 'anciens.json'), JSON.stringify(cas.map((un, rang) => [un.nom, resultats[rang]]), null, 1));
for (const ecart of ecarts.slice(0, 15)) console.log('\n' + ecart.nom + '\n  ancien  : ' + ecart.ancien.slice(0, 400) + '\n  nouveau : ' + ecart.nouveau?.slice(0, 400));
process.exitCode = ecarts.length || listeNouvelle !== listeAncienne ? 1 : 0;
