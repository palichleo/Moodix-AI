// L'agent (étape 6) : un message au faux modèle local, le flux de sa réponse, le texte exact qu'il a reçu (comparé
// au caractère près), le nom de la conversation, les modèles distants (le faux fournisseur, sur 127.0.0.1).
const conversation = '33333333-3333-4333-8333-333333333333',
  tour = '44444444-4444-4444-8444-444444444444';
export default {
  nom: 'agent',
  preparation: 'moteurs',
  journaux: ['llama', 'distant'],
  etapes: [
    { methode: 'POST', chemin: '/api/start', corps: {} },
    { chemin: '/api/status', attendre: { jusqua: r => r?.state === 'ready', delai: 30000 } },
    // Le compte du contexte : le texte envoyé au modèle (consignes, outils) se construit avec l'agent.
    { methode: 'POST', chemin: '/api/context', corps: { messages: [{ role: 'user', content: 'Combien de jetons ?' }] } },
    {
      methode: 'POST',
      chemin: '/api/chat',
      corps: { messages: [{ role: 'user', content: 'Bonjour, qui es-tu ?' }], conversationId: conversation, turnId: tour, project: 'inbox' },
    },
    { methode: 'POST', chemin: '/api/history/title', corps: { id: conversation, contents: ['Bonjour, qui es-tu ?'] } },
    { chemin: '/api/remote' },
    ({ distant }) => ({
      nom: 'liste des modèles du faux fournisseur',
      methode: 'POST',
      chemin: '/api/remote/models',
      corps: { preset: 'custom', name: 'Juge', baseUrl: distant, key: 'cle-du-juge' },
    }),
    ({ distant }) => ({
      nom: 'essai du faux fournisseur',
      methode: 'POST',
      chemin: '/api/remote/test',
      corps: { preset: 'custom', name: 'Juge', baseUrl: distant, model: 'juge-1', key: 'cle-du-juge' },
    }),
    { methode: 'POST', chemin: '/api/stop', corps: {} },
  ],
};
