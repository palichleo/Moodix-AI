// Les mises à jour (étape 9) : rien n'est installé.
export default {
  nom: 'installation',
  preparation: 'vide',
  etapes: [
    { chemin: '/api/updates' },
    { chemin: '/api/updates/install' },
    { chemin: '/api/updates/session' },
    { methode: 'POST', chemin: '/api/updates/session/clear', corps: {} },
    { methode: 'POST', chemin: '/api/updates/install', corps: {} },
  ],
};
