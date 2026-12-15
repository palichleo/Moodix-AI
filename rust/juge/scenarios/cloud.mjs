import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Les créations cloud (étape 5) : la page Cloud sans compte, la clé de Runware, l'accord et le plafond, « Vos
// données », le catalogue de Runware (lu chez le faux service) et ses prix, le registre, les créations perdues de vue,
// la clé retirée. Contre les faux services de tests/fixtures/fake-cloud.mjs (`cloud: true`) : rien de payé.
export default {
  nom: 'cloud',
  cloud: true,
  // Les modèles livrés des deux côtés (le nouveau serveur les a toujours), dans un ancien dossier que la reprise
  // reconnaît : la table des modèles se compare.
  preparation: async dossiers =>
    writeFile(
      join(dossiers.donnees, 'generation.json'),
      JSON.stringify({ enabled: true, autoAllow: false, pythonPath: '', modelsDir: dossiers.modeles }),
    ),
  journaux: ['cloud'],
  etapes: [
    { chemin: '/api/cloud' },
    { chemin: '/api/cloud/catalog?account=runware' },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'openrouter', on: true, accord: { adult: true, understood: true, cap: 10 } } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'inconnu', on: true } },
    { methode: 'POST', chemin: '/api/cloud/key', corps: { account: 'openrouter', key: 'x' } },
    { methode: 'POST', chemin: '/api/cloud/key', corps: { account: 'runware', key: 'rw test' } },
    { methode: 'POST', chemin: '/api/cloud/key', corps: { account: 'runware', key: 'Bearer rw-test' } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: true } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: true, accord: { adult: true, understood: true } } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: true, accord: { adult: true, understood: true, cap: 7 } } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: true, accord: { adult: true, understood: true, cap: null } } },
    { chemin: '/api/cloud' },
    { chemin: '/api/cloud/catalog?account=runware' },
    { chemin: '/api/cloud/catalog?account=inconnu' },
    { methode: 'POST', chemin: '/api/cloud/cap', corps: { account: 'runware', cap: 25 } },
    { methode: 'POST', chemin: '/api/cloud/cap', corps: { account: 'runware' } },
    { methode: 'POST', chemin: '/api/cloud/cap', corps: { account: 'runware', cap: '50' } },
    { methode: 'POST', chemin: '/api/cloud/data', corps: { account: 'openrouter', training: 'allow', visible: true } },
    { methode: 'POST', chemin: '/api/cloud/data', corps: { account: 'runware', training: 'oui' } },
    { methode: 'POST', chemin: '/api/cloud/via', corps: { model: 'cloud:seedance-2-0-mini', account: 'runware' } },
    { methode: 'POST', chemin: '/api/cloud/via', corps: { model: 'cloud:seedance-2-0-mini', account: 'personne' } },
    { methode: 'POST', chemin: '/api/cloud/spent', corps: { account: 'runware' } },
    { methode: 'POST', chemin: '/api/cloud/spent', corps: { account: 'openrouter' } },
    { chemin: '/api/cloud/spending' },
    { methode: 'POST', chemin: '/api/cloud/lost/seen', corps: { id: 'inconnue' } },
    { methode: 'POST', chemin: '/api/cloud/lost/find', corps: { id: 'inconnue' } },
    { methode: 'POST', chemin: '/api/cloud/spending/seen', corps: {} },
    // La table des modèles avec le cloud (lib/model-director.mjs) : un modèle ajouté, proposé ou non, défaut d'un usage,
    // nommé dans le Studio (sa proposition, son prix), retiré.
    { chemin: '/api/capabilities' },
    { methode: 'POST', chemin: '/api/cloud/models', corps: { model: 'cloud:seedance-2-0-mini', added: true } },
    { methode: 'POST', chemin: '/api/cloud/models', corps: { model: 'cloud:seedance-2-0-mini', offered: false } },
    { methode: 'POST', chemin: '/api/cloud/models', corps: { model: 'pas-cloud', added: true } },
    { methode: 'POST', chemin: '/api/capabilities/default', corps: { usage: 'video', model: 'cloud:seedance-2-0-mini' } },
    { methode: 'POST', chemin: '/api/cloud/models', corps: { model: 'cloud:seedance-2-0-mini', offered: true } },
    { chemin: '/api/capabilities' },
    {
      methode: 'POST',
      chemin: '/api/tools/action',
      corps: {
        name: 'create_video',
        studio: true,
        conversationId: '57ad1000-0000-4000-8000-000000000001',
        arguments: { prompt: 'Un renard roux court dans la neige.', duration: 5, workflow: 'cloud:seedance-2-0-mini' },
      },
    },
    { methode: 'POST', chemin: '/api/capabilities/default', corps: { usage: 'video', model: null } },
    { methode: 'POST', chemin: '/api/cloud/models', corps: { model: 'cloud:seedance-2-0-mini', added: false } },
    { chemin: '/api/capabilities' },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: false } },
    { methode: 'POST', chemin: '/api/cloud/creations', corps: { account: 'runware', on: true } },
    { methode: 'POST', chemin: '/api/cloud/key', corps: { account: 'runware', key: '' } },
    { chemin: '/api/cloud' },
  ],
};
