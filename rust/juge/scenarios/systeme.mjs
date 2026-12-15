// Le serveur lui-même : qui répond, son état, la page, la protection, les refus génériques, l'arrêt vérifié.
// (Portées à l'étape 1 : tout doit y être identique.)
export default {
  nom: 'systeme',
  preparation: 'vide',
  etapes: [
    { chemin: '/api/bootstrap?brief=1', sansCle: true },
    { chemin: '/api/bootstrap', sansCle: true },
    { chemin: '/api/status' },
    { nom: 'status sans clé', chemin: '/api/status', sansCle: true },
    { nom: 'status, mauvaise clé', chemin: '/api/status', entetes: { Authorization: 'Bearer 00' } },
    { chemin: '/', sansCle: true },
    { chemin: '/app.js', sansCle: true },
    { chemin: '/moodix.css', sansCle: true },
    { chemin: '/fonts/Jost-latin.woff2', sansCle: true },
    { chemin: '/index.html', sansCle: true },
    { chemin: '/fonts/OFL-Jost.txt', sansCle: true },
    { chemin: '/rien.js', sansCle: true },
    { nom: 'hôte étranger', chemin: '/', sansCle: true, entetes: { Host: 'exemple.com' } },
    { nom: 'origine étrangère', chemin: '/api/status', entetes: { Origin: 'http://exemple.com' } },
    { nom: 'demande d’un autre site', chemin: '/', sansCle: true, entetes: { 'Sec-Fetch-Site': 'cross-site' } },
    { nom: 'GET inconnu', chemin: '/api/inconnue' },
    { nom: 'POST inconnu', methode: 'POST', chemin: '/api/inconnue', corps: {} },
    { nom: 'POST inconnu, pas du JSON', methode: 'POST', chemin: '/api/inconnue', corps: '{}', entetes: { 'Content-Type': 'text/plain' } },
    { nom: 'POST inconnu, un tableau', methode: 'POST', chemin: '/api/inconnue', corps: '[]' },
    { nom: 'POST inconnu, JSON invalide', methode: 'POST', chemin: '/api/inconnue', corps: '{' },
    { nom: 'arrêt d’une autre instance', methode: 'POST', chemin: '/api/shutdown', corps: { onlyIfIdle: true, installationId: 'x', sourceRevision: 'y' } },
  ],
};
