// Les modèles (étape 3) : « Vos LLM », la page Modèles, la table des usages, les téléchargements, llama.cpp — sans
// réseau (ni GitHub ni Hugging Face).
export default {
  nom: 'modeles',
  preparation: 'moteurs',
  etapes: [
    { chemin: '/api/models' },
    { chemin: '/api/model-licenses' },
    { chemin: '/api/downloads' },
    { chemin: '/api/capabilities' },
    { chemin: '/api/llama' },
    { chemin: '/api/generation' },
    { methode: 'POST', chemin: '/api/models/remove', corps: { id: 'inconnu' } },
    { methode: 'POST', chemin: '/api/downloads/start', corps: { id: 'inconnu' } },
    { methode: 'POST', chemin: '/api/downloads/cancel', corps: {} },
  ],
};
