// Les modèles (étape 3) : « Vos LLM », la page Modèles, la table des usages, les téléchargements, llama.cpp — sans
// réseau (ni GitHub ni Hugging Face). Le jeton Hugging Face va dans le coffre en mémoire du nouveau serveur
// (MOODIX_COFFRE), dans un fichier du dossier de travail de l'ancien.
import { join } from 'node:path';

const krea = 'fefb88eb-8311-4409-b636-6efbb42e952c';
const chemin = (env, ...parts) => join(env.dossiers.modeles, ...parts);

export default {
  nom: 'modeles',
  preparation: 'modeles',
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
