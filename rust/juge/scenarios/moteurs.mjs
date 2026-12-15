// Les moteurs (étape 4) : le faux llama-server démarré par le serveur, prêt, le contexte compté, arrêté ; le moteur
// des créations (le faux Python) démarré au lancement ; la dictée sans téléchargement.
export default {
  nom: 'moteurs',
  preparation: 'moteurs',
  journaux: ['llama'],
  etapes: [
    { chemin: '/api/status', attendre: { jusqua: r => r?.runner?.state === 'ready', delai: 20000 } },
    { methode: 'POST', chemin: '/api/config', corps: {} },
    { methode: 'POST', chemin: '/api/start', corps: {} },
    { chemin: '/api/status', attendre: { jusqua: r => r?.state === 'ready', delai: 30000 } },
    { methode: 'POST', chemin: '/api/context', corps: { messages: [{ role: 'user', content: 'Combien de jetons ?' }] } },
    { methode: 'POST', chemin: '/api/stop', corps: {} },
    { chemin: '/api/status' },
    { chemin: '/api/dictation', seulStatut: true },
  ],
};
