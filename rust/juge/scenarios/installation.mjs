// L'installation et les mises à jour (étape 9) : rien n'est installé, rien n'est créé sur le Bureau.
export default {
  nom: 'installation',
  preparation: 'vide',
  etapes: [
    { chemin: '/api/updates' },
    { chemin: '/api/updates/install' },
    { chemin: '/api/updates/session' },
    { methode: 'POST', chemin: '/api/updates/session/clear', corps: {} },
    { methode: 'POST', chemin: '/api/updates/install', corps: {} },
    { chemin: '/api/shortcut', seulStatut: true },
    { methode: 'POST', chemin: '/api/setup/folder', corps: { path: 'relatif' } },
  ],
};
