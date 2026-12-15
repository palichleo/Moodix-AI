// La création (étape 5) : ce que le Studio lit, la création en cours (aucune), les refus d'une proposition inconnue,
// le réglage « lancer seules », le compte cloud (aucun) ; puis une demande du Studio dont le modèle n'a pas ses
// fichiers (ce qu'il faut télécharger, dit à la page), et les refus en mots de chaque route d'une création.
const C = '11111111-1111-4111-8111-111111111111',
  inconnue = '22222222-2222-4222-8222-222222222222';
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
    // Le modèle d'une image n'a pas ses fichiers ici : ce qu'il faut télécharger.
    {
      methode: 'POST',
      chemin: '/api/tools/action',
      corps: { name: 'create_image', conversationId: C, studio: true, arguments: { prompt: 'Un renard', seed: 3 } },
    },
    { methode: 'POST', chemin: '/api/tools/action', corps: { name: 'upscale', conversationId: C, arguments: {} } },
    {
      methode: 'POST',
      chemin: '/api/tools/action',
      corps: { name: 'upscale', conversationId: C, arguments: { source: { output: inconnue } } },
    },
    { methode: 'POST', chemin: '/api/tools/action', corps: { name: 'upscale', conversationId: C, styles: [], arguments: {} } },
    { methode: 'POST', chemin: '/api/tools/revise', corps: { requestId: inconnue, approvalToken: 'x', edits: {} } },
    { methode: 'POST', chemin: '/api/tools/again', corps: { requestId: inconnue } },
    { methode: 'POST', chemin: '/api/tools/series', corps: { series: inconnue } },
    { methode: 'POST', chemin: '/api/tools/series', corps: { series: inconnue, end: true } },
    { methode: 'POST', chemin: '/api/tools/recover', corps: {} },
    { methode: 'POST', chemin: '/api/tools/leave', corps: {} },
    { methode: 'POST', chemin: '/api/tools/remake', corps: { conversationId: 'x', id: inconnue } },
    { methode: 'POST', chemin: '/api/tools/remake', corps: { conversationId: C, id: inconnue } },
    { methode: 'POST', chemin: '/api/tools/cancel', corps: { requestId: inconnue } },
    { methode: 'POST', chemin: '/api/tools/cancel', corps: { jobId: 'pas-un-identifiant' } },
    { chemin: `/media/job-preview/${inconnue}/1?key=${'0'.repeat(64)}` },
  ],
};
