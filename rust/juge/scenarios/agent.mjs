// L'agent (étape 6) : un message au faux modèle local, le flux de sa réponse, le texte exact qu'il a reçu (comparé
// au caractère près), le nom de la conversation, les modèles distants (le faux fournisseur, sur 127.0.0.1) : une
// connexion gardée et choisie pour le chat, ses modèles, son choix dans la barre, les fournisseurs de la liste (Claude
// par une clé : son API Models visée sur le faux), les connexions par le navigateur ouvertes puis annulées.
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
    ({ distant }) => ({
      nom: 'connexion gardée, sa clé jamais rendue',
      methode: 'POST',
      chemin: '/api/remote/save',
      corps: { preset: 'custom', name: 'Juge', baseUrl: distant, model: 'juge-1', key: 'cle-du-juge', vision: true },
      garder: { connexion: r => r.saved.id },
    }),
    { nom: 'choisie pour le chat', methode: 'POST', chemin: '/api/remote/select', corps: { id: '{{connexion}}' } },
    { nom: 'ses modèles dans la barre', chemin: '/api/remote/options?again=1' },
    { nom: 'un autre modèle choisi', methode: 'POST', chemin: '/api/remote/choice', corps: { model: 'juge-2' } },
    { nom: 'un modèle que le service ne propose pas', methode: 'POST', chemin: '/api/remote/choice', corps: { model: 'inconnu' } },
    { chemin: '/api/status' },
    { nom: 'revenu au modèle local', methode: 'POST', chemin: '/api/remote/select', corps: { id: null } },
    { nom: 'connexion retirée', methode: 'POST', chemin: '/api/remote/remove', corps: { id: '{{connexion}}' } },
    { nom: 'OpenRouter sans compte', methode: 'POST', chemin: '/api/remote/provider', corps: { provider: 'openrouter' } },
    { nom: 'ChatGPT sans compte', methode: 'POST', chemin: '/api/remote/provider', corps: { provider: 'chatgpt' } },
    { nom: 'Claude par sa clé', methode: 'POST', chemin: '/api/remote/provider', corps: { provider: 'claude', key: 'cle-du-juge' } },
    { nom: 'Claude retiré', methode: 'POST', chemin: '/api/remote/forget', corps: { provider: 'claude' } },
    // L'adresse de la page de connexion porte un état et un défi tirés au hasard : le statut seulement.
    { nom: 'connexion à ChatGPT ouverte', methode: 'POST', chemin: '/api/remote/chatgpt/start', corps: {}, seulStatut: true },
    { nom: 'connexion à ChatGPT annulée', methode: 'POST', chemin: '/api/remote/chatgpt/cancel', corps: {} },
    { nom: 'connexion à OpenRouter ouverte', methode: 'POST', chemin: '/api/remote/openrouter/start', corps: {}, seulStatut: true },
    { nom: 'connexion à OpenRouter annulée', methode: 'POST', chemin: '/api/remote/openrouter/cancel', corps: {} },
    { methode: 'POST', chemin: '/api/stop', corps: {} },
  ],
};
