// Compare « Vos LLM » de l'ancien serveur (lib/models.mjs, lib/llm-facts.mjs) et de moodix-models sur un vrai dossier
// de modèles : la recherche (LLM trouvés, dossiers qui ne se lisent pas) et ce que chaque fichier dit. En-têtes
// seulement ; rien n'est écrit à côté des modèles (la liste de l'ancien code va dans le dossier de travail).
//
//   node rust/outils/comparer-bibliotheque.mjs <programme comparer> <dossier des modèles> <dossier de travail>
//
// <programme comparer> : rust/target/…/examples/comparer_modeles(.exe) (cargo build -p moodix-models --example comparer_modeles).
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, dossier, travail] = process.argv.slice(2);
const racine = resolve(import.meta.dirname, '..', '..');
const { ModelLibrary } = await import(pathToFileURL(join(racine, 'lib', 'models.mjs')).href);
const { llmFacts } = await import(pathToFileURL(join(racine, 'lib', 'llm-facts.mjs')).href);

const ancienne = new ModelLibrary(join(travail, 'models.json'), dossier);
const { detected, errors } = await ancienne.scan();
const facts = {};
for (const llm of detected) facts[llm.id] = await llmFacts(llm.modelPath);
// Chaque GGUF posé à même LLMs (ni dossier ni projecteur) : ajouté comme « Ajouter un LLM » le fait, un par un.
const llms = join(dossier, 'LLMs');
const montres = readdirSync(llms)
  .filter(nom => /\.gguf$/i.test(nom) && !/mmproj/i.test(nom))
  .sort()
  .map(nom => join(llms, nom));
const located = [];
for (const chemin of montres) {
  rmSync(join(travail, 'montre.json'), { force: true });
  const seule = new ModelLibrary(join(travail, 'montre.json'), join(travail, 'vide'));
  try {
    const { profile, known } = await seule.locate(chemin);
    located.push({ profile, known, facts: await llmFacts(profile.modelPath) });
  } catch (error) {
    located.push({ error: error.message });
  }
}
const ancien = { detected, errors, facts, located };
const nouveau = JSON.parse(
  execFileSync(programme, ['bibliotheque', dossier, join(racine, 'runner', 'families'), ...montres], { encoding: 'utf8', maxBuffer: 1 << 26 }),
);

let memes = 0,
  differents = 0;
const dire = (quoi, a, b) => {
  if (JSON.stringify(a) === JSON.stringify(b)) memes += 1;
  else {
    differents += 1;
    console.log(`différent · ${quoi}\n  ancien  ${JSON.stringify(a)}\n  nouveau ${JSON.stringify(b)}`);
  }
};
dire('nombre de LLM trouvés', ancien.detected.length, nouveau.detected.length);
dire('nombre de dossiers illisibles', ancien.errors.length, nouveau.errors.length);
for (let rang = 0; rang < Math.max(ancien.detected.length, nouveau.detected.length); rang++)
  for (const champ of ['id', 'name', 'modelPath', 'projectorPath'])
    dire(`LLM ${rang} · ${champ}`, ancien.detected[rang]?.[champ], nouveau.detected[rang]?.[champ]);
for (let rang = 0; rang < Math.max(ancien.errors.length, nouveau.errors.length); rang++)
  for (const champ of ['name', 'error']) dire(`dossier illisible ${rang} · ${champ}`, ancien.errors[rang]?.[champ], nouveau.errors[rang]?.[champ]);
for (let rang = 0; rang < montres.length; rang++) {
  const [a, b] = [ancien.located[rang], nouveau.located[rang]];
  for (const champ of ['error', 'known']) dire(`GGUF montré ${rang} · ${champ}`, a?.[champ], b?.[champ]);
  for (const champ of ['id', 'name', 'modelPath', 'projectorPath']) dire(`GGUF montré ${rang} · ${champ}`, a?.profile?.[champ], b?.profile?.[champ]);
  for (const champ of new Set([...Object.keys(a?.facts ?? {}), ...Object.keys(b?.facts ?? {})]))
    dire(`GGUF montré ${rang} · faits · ${champ}`, a?.facts?.[champ], b?.facts?.[champ]);
}
for (const id of new Set([...Object.keys(ancien.facts), ...Object.keys(nouveau.facts)])) {
  const [a, b] = [ancien.facts[id] ?? null, nouveau.facts[id] ?? null];
  for (const champ of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) dire(`faits ${id.slice(0, 8)} · ${champ}`, a?.[champ], b?.[champ]);
}
console.log(`\n${montres.length} GGUF montrés un par un, ${ancien.detected.length} LLM trouvés, ${ancien.errors.length} dossiers illisibles (ancien code) ; ${memes} champs identiques, ${differents} différents.`);
if (differents) process.exitCode = 1;
