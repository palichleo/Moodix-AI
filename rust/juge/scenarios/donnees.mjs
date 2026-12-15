// Les fiches (étape 2) : projets, une conversation enregistrée, renommée, déplacée, mise à la corbeille et rendue,
// les listes des Archives, des références, des bobines, de la Distribution, les préférences ; puis ce qui se refuse ou
// se protège : une image jointe et son adresse signée, une page périmée, des textes limites (émoji coupé, blancs,
// caractères de contrôle), des identifiants et des projets invalides, « Supprimer l'historique », l'effacement.
import { createHash } from 'node:crypto';

const conversation = '11111111-1111-4111-8111-111111111111',
  seconde = '55555555-5555-4555-8555-555555555555';
// Une image PNG (sa signature, puis de quoi l'identifier) : l'original joint, nommé par son empreinte.
const jointe = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('jointe du juge')]),
  nomJointe = `original-${createHash('sha256').update(jointe).digest('hex')}.png`;
// Un premier message long : son nom en garde 120 unités, l'émoji qui finit à la 120e entier.
const long = 'a'.repeat(118) + '🎬🎬 fin';
export default {
  nom: 'donnees',
  preparation: 'vide',
  etapes: [
    { chemin: '/api/projects' },
    { methode: 'POST', chemin: '/api/projects/save', corps: { name: 'Projet du juge' }, garder: { projet: r => r.project.id } },
    { methode: 'POST', chemin: '/api/projects/save', corps: { name: '' } },
    { chemin: '/api/projects' },
    {
      methode: 'POST',
      chemin: '/api/history/save',
      corps: {
        id: conversation,
        projectId: 'inbox',
        incomplete: false,
        messages: [
          { role: 'user', content: 'Une forêt la nuit, été comme hiver' },
          { role: 'assistant', content: 'Voici une idée de forêt.' },
        ],
      },
    },
    { chemin: '/api/history' },
    { chemin: `/api/history/${conversation}` },
    { methode: 'POST', chemin: '/api/history/rename', corps: { id: conversation, title: 'Forêt du juge' } },
    { methode: 'POST', chemin: '/api/projects/move', corps: { id: conversation, projectId: '{{projet}}' } },
    { chemin: `/api/takes/preview?project={{projet}}&conversation=${conversation}` },
    { chemin: `/api/gallery/${conversation}?images=0` },
    { chemin: '/api/library?images=0' },
    { chemin: '/api/takes/conversations' },
    { chemin: '/api/project-gallery/{{projet}}?images=0' },
    { chemin: '/api/resources' },
    { chemin: '/api/montages/inbox' },
    { chemin: '/api/distribution/inbox' },
    { methode: 'POST', chemin: '/api/preferences', corps: { watermark: 'aucun' } },
    { methode: 'POST', chemin: '/api/preferences', corps: { saveHistory: true } },
    { methode: 'POST', chemin: '/api/history/delete', corps: { id: conversation } },
    { methode: 'POST', chemin: '/api/history/delete', corps: { id: conversation, confirm: true } },
    { chemin: '/api/history/trash' },
    { methode: 'POST', chemin: '/api/history/restore', corps: { id: conversation } },
    { chemin: '/api/history' },
    { methode: 'POST', chemin: '/api/projects/delete', corps: { id: '{{projet}}', confirm: true } },
    { chemin: '/api/projects' },
    // Une image jointe, gardée telle quelle, puis nommée par la conversation qui l'enregistre.
    {
      nom: 'image jointe',
      methode: 'POST',
      chemin: '/api/attachments',
      corps: jointe,
      entetes: { 'Content-Type': 'image/png', 'X-Conversation-Id': seconde },
      garder: { vue: r => r.view },
    },
    {
      nom: 'pas une image',
      methode: 'POST',
      chemin: '/api/attachments',
      corps: Buffer.from('GIF89a'),
      entetes: { 'Content-Type': 'image/gif', 'X-Conversation-Id': seconde },
    },
    {
      nom: 'image jointe, identifiant invalide',
      methode: 'POST',
      chemin: '/api/attachments',
      corps: jointe,
      entetes: { 'Content-Type': 'image/png', 'X-Conversation-Id': '../../data' },
    },
    { nom: 'image jointe vue', chemin: '{{vue}}', sansCle: true },
    { nom: 'image jointe sans sa clé', chemin: `/media/attachments/${seconde}/${nomJointe}`, sansCle: true },
    { nom: 'image jointe, clé d’une autre', chemin: `/media/attachments/${seconde}/${nomJointe.replace('.png', '.jpg')}?key=0`, sansCle: true },
    { nom: 'image jointe au nom invalide', chemin: `/api/attachments/${seconde}/....` },
    {
      nom: 'enregistrée avec son image et un émoji coupé',
      methode: 'POST',
      chemin: '/api/history/save',
      corps: {
        id: seconde,
        projectId: 'inbox',
        messages: [
          { role: 'user', content: [{ type: 'text', text: long }, { type: 'image_url', file: nomJointe, ref: '#ref2', resource: 'x' }] },
          { role: 'assistant', content: 'Une demi-paire seule : \ud83c, et des blancs\u00a0\u2028.', reasoning_seconds: 0.4 },
        ],
      },
    },
    { chemin: `/api/history/${seconde}` },
    {
      nom: 'une page qui n’avait pas lu le dernier enregistrement',
      methode: 'POST',
      chemin: '/api/history/save',
      corps: { id: seconde, revision: 0, messages: [{ role: 'user', content: 'périmée' }] },
    },
    {
      nom: 'une image jointe que le serveur n’a pas',
      methode: 'POST',
      chemin: '/api/history/save',
      corps: { id: seconde, messages: [{ role: 'user', content: [{ type: 'image_url', file: 'original-' + '0'.repeat(64) + '.png' }] }] },
    },
    {
      nom: 'un rôle inconnu',
      methode: 'POST',
      chemin: '/api/history/save',
      corps: { id: seconde, messages: [{ role: 'system', content: 'x' }] },
    },
    { nom: 'un projet invalide', methode: 'POST', chemin: '/api/history/save', corps: { id: seconde, projectId: '../x', messages: [{ role: 'user', content: 'x' }] } },
    { nom: 'un identifiant invalide', methode: 'POST', chemin: '/api/history/save', corps: { id: 'ABC', messages: [{ role: 'user', content: 'x' }] } },
    { nom: 'lue, identifiant invalide', chemin: '/api/history/..%2Fconfig' },
    { nom: 'lue, absente', chemin: '/api/history/66666666-6666-4666-8666-666666666666' },
    {
      nom: 'renommée avec des blancs et un émoji',
      methode: 'POST',
      chemin: '/api/history/rename',
      corps: { id: seconde, title: ' \t🎬  Forêt\n de nuit\u00a0' },
    },
    { nom: 'renommée trop long', methode: 'POST', chemin: '/api/history/rename', corps: { id: seconde, title: 'b'.repeat(121) } },
    { nom: 'renommée, que des blancs', methode: 'POST', chemin: '/api/history/rename', corps: { id: seconde, title: ' \n ' } },
    { chemin: '/api/history' },
    // « Supprimer l'historique » : tout à la corbeille ; puis une conversation effacée pour de bon.
    { nom: 'tout supprimer sans confirmer', methode: 'POST', chemin: '/api/history/clear', corps: {} },
    { nom: 'tout supprimer', methode: 'POST', chemin: '/api/history/clear', corps: { confirm: true } },
    { chemin: '/api/history' },
    { chemin: '/api/history/trash' },
    { nom: 'effacée sans confirmer', methode: 'POST', chemin: '/api/history/erase', corps: { id: seconde } },
    { nom: 'effacée pour de bon', methode: 'POST', chemin: '/api/history/erase', corps: { id: seconde, confirm: true } },
    { nom: 'effacée une seconde fois', methode: 'POST', chemin: '/api/history/erase', corps: { id: seconde, confirm: true } },
    { nom: 'son image jointe, partie avec elle', chemin: '{{vue}}', sansCle: true },
    { nom: 'rendue, plus dans la corbeille', methode: 'POST', chemin: '/api/history/restore', corps: { id: seconde } },
    { chemin: '/api/history/trash' },
    // (Après « Supprimer l'historique » : l'ancien serveur laissait le dossier de cette conversation refusée, et le
    // comptait parmi celles mises à la corbeille.)
    { nom: 'un projet qui n’existe pas', methode: 'POST', chemin: '/api/history/save', corps: { id: '66666666-6666-4666-8666-666666666666', projectId: '77777777-7777-4777-8777-777777777777', messages: [{ role: 'user', content: 'x' }] } },
    // L'historique désactivé : rien ne s'enregistre ni ne se lit.
    { methode: 'POST', chemin: '/api/preferences', corps: { saveHistory: false } },
    { nom: 'enregistrée sans historique', methode: 'POST', chemin: '/api/history/save', corps: { id: seconde, messages: [{ role: 'user', content: 'x' }] } },
    { nom: 'liste sans historique', chemin: '/api/history' },
  ],
};
