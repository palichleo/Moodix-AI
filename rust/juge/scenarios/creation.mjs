// La création (étape 5) : ce que le Studio lit, la création en cours (aucune), les refus d'une proposition
// inconnue, le réglage « lancer seules », le compte cloud (aucun).
export default {
  nom: 'creation',
  preparation: 'moteurs',
  journaux: ['python'],
  etapes: [
    { chemin: '/api/status', attendre: { jusqua: r => r?.runner?.state === 'ready', delai: 20000 } },
    { chemin: '/api/tools/job' },
    { chemin: '/api/tools/actions' },
    { chemin: '/api/studio' },
    { chemin: '/api/cloud' },
    { methode: 'POST', chemin: '/api/auto-launch', corps: { media: 'image', on: true } },
    { methode: 'POST', chemin: '/api/auto-launch', corps: { media: 'son', on: true } },
    { methode: 'POST', chemin: '/api/tools/cancel', corps: {} },
    { methode: 'POST', chemin: '/api/tools/execute', corps: { requestId: '22222222-2222-4222-8222-222222222222' } },
    { methode: 'POST', chemin: '/api/tools/action', corps: { name: 'inconnue', arguments: {} } },
  ],
};
