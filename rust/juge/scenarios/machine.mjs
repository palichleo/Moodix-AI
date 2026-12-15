// La machine (étape 3) : ce que le serveur refuse d'ouvrir, les mesures en direct (leur forme seulement : les
// nombres changent d'une seconde à l'autre). Rien n'est ouvert pour de vrai.
export default {
  nom: 'machine',
  preparation: 'vide',
  etapes: [
    { methode: 'POST', chemin: '/api/links/open', corps: { url: 'javascript:alert(1)' } },
    { methode: 'POST', chemin: '/api/links/open', corps: { url: 'file:///C:/Windows' } },
    { methode: 'POST', chemin: '/api/files/open', corps: { path: '' } },
    { methode: 'POST', chemin: '/api/files/open', corps: { path: '/pas/un/dossier/des/modeles' } },
    { methode: 'POST', chemin: '/api/files/choose', corps: { kind: 'inconnu' } },
    { chemin: '/api/system/live?since=0', seulStatut: true },
  ],
};
