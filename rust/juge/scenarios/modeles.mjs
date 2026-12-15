// Les modèles (étape 3) : « Vos LLM », la page Modèles, la table des usages, les téléchargements, llama.cpp — sans
// réseau (ni GitHub ni Hugging Face). Le jeton Hugging Face va dans le coffre en mémoire du nouveau serveur
// (MOODIX_COFFRE), dans un fichier du dossier de travail de l'ancien.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const krea = 'fefb88eb-8311-4409-b636-6efbb42e952c';
const chemin = (env, ...parts) => join(env.dossiers.modeles, ...parts);

export default {
  nom: 'modeles',
  // Des LLM factices (un seul, un avec son projecteur, un dossier ambigu, un GGUF ailleurs), et le dossier des modèles
  // de la génération : l'ancien serveur cherche sinon les LLM dans <dépôt>/models, là où le nouveau prend --models-dir.
  preparation: async dossiers => {
    const gguf = async (dossier, nom) => {
      await mkdir(join(dossiers.modeles, ...dossier), { recursive: true });
      await writeFile(join(dossiers.modeles, ...dossier, nom), Buffer.from('GGUF\x03\0\0\0'));
    };
    await gguf(['LLMs', 'Juge'], 'juge-Q4_K_M.gguf');
    await gguf(['LLMs', 'Vision'], 'vision-Q8_0.gguf');
    await gguf(['LLMs', 'Vision'], 'mmproj-vision-F16.gguf');
    await gguf(['Ambigu'], 'a.gguf');
    await gguf(['Ambigu'], 'b.gguf');
    await gguf(['Ailleurs'], 'montre-Q6_K.gguf');
    await writeFile(
      join(dossiers.donnees, 'generation.json'),
      JSON.stringify({ enabled: true, autoAllow: false, pythonPath: '', modelsDir: dossiers.modeles }),
    );
  },
  etapes: [
    { chemin: '/api/models' },
    { chemin: '/api/model-licenses' },
    { chemin: '/api/downloads' },
    { chemin: '/api/capabilities' },
    { chemin: '/api/llama' },
    { chemin: '/api/generation' },
    env => ({
      methode: 'POST',
      chemin: '/api/models/add',
      corps: { modelPath: chemin(env, 'LLMs', 'Juge', 'juge-Q4_K_M.gguf'), projectorPath: '', name: 'Le juge' },
      garder: { juge: corps => corps.profile.id },
    }),
    { methode: 'POST', chemin: '/api/models/select', corps: { id: '{{juge}}' } },
    { chemin: '/api/models' },
    env => ({ methode: 'POST', chemin: '/api/models/locate', corps: { path: chemin(env, 'Ailleurs', 'montre-Q6_K.gguf') } }),
    env => ({ methode: 'POST', chemin: '/api/models/locate', corps: { path: chemin(env, 'Ailleurs', 'absent.gguf') } }),
    { methode: 'POST', chemin: '/api/models/remove', corps: { id: '{{juge}}' } },
    { methode: 'POST', chemin: '/api/models/remove', corps: { id: '{{juge}}' } },
    { methode: 'POST', chemin: '/api/models/remove', corps: { id: 'inconnu' } },
    { methode: 'POST', chemin: '/api/models/select', corps: { id: '../mauvais' } },
    { methode: 'POST', chemin: '/api/downloads/token', corps: { token: 'a b' } },
    { methode: 'POST', chemin: '/api/downloads/token', corps: { token: 'hf_jugejugejugejuge' } },
    { chemin: '/api/downloads' },
    { methode: 'POST', chemin: '/api/downloads/token', corps: { token: '' } },
    { methode: 'POST', chemin: '/api/downloads/start', corps: { id: 'inconnu' } },
    // Krea 2 : sa licence à conditions se confirme avant que rien ne parte.
    { methode: 'POST', chemin: '/api/downloads/start', corps: { id: krea } },
    { methode: 'POST', chemin: '/api/downloads/cancel', corps: {} },
  ],
};
