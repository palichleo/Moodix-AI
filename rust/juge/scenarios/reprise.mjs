// Les fiches d'un dossier déjà rempli (étape 2), comme les essais de tests/ le préparaient pour createApplication
// (history.mjs, history-guards.mjs, history-delete.mjs, projects.mjs, takes.mjs, library.mjs, library-index.mjs,
// output-presence.mjs, erase-media.mjs) : l'ancien serveur lit le dossier préparé, le nouveau sa reprise. Des
// conversations (un ancien nom du Studio, une image jointe, une à la corbeille), des prises numérotées par projet,
// une prise dans la corbeille des prises, les compteurs, les projets et les préférences ; puis ce que la page en
// demande, et ce qu'elle y change.
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const C1 = '11111111-1111-4111-8111-111111111111',
  C2 = '22222222-2222-4222-8222-222222222222',
  C3 = '33333333-3333-4333-8333-333333333333',
  C4 = '66666666-6666-4666-8666-666666666666',
  P = '44444444-4444-4444-8444-444444444444',
  R1 = 'aaaaaaaa-0000-4000-8000-000000000001',
  R2 = 'aaaaaaaa-0000-4000-8000-000000000002',
  R3 = 'aaaaaaaa-0000-4000-8000-000000000003',
  L1 = 'bbbbbbbb-0000-4000-8000-000000000001';

// Une image PNG de 2 × 3 (sa signature, puis son en-tête IHDR) : de quoi être lue et mesurée.
const png = texte => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x02\0\0\0\x03\x08\x02\0\0\0', 'latin1'), Buffer.from(texte)]);
const jointe = png('jointe'),
  nomJointe = `original-${createHash('sha256').update(jointe).digest('hex')}.png`;

const ecrire = async (chemin, contenu) => {
  await mkdir(join(chemin, '..'), { recursive: true });
  await writeFile(chemin, typeof contenu === 'string' || Buffer.isBuffer(contenu) ? contenu : JSON.stringify(contenu, null, 2));
};

const fiche = (id, title, projectId, messages, plus = {}) => ({
  version: 1,
  id,
  title,
  projectId,
  createdAt: plus.createdAt ?? '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  incomplete: false,
  ...(plus.titled ? { titled: plus.titled } : {}),
  revision: plus.revision ?? 1,
  messages,
});

const sortie = (subfolder, filename, take, plus = {}) => ({ source: { filename, subfolder, type: 'output' }, take, ...plus });

const manifeste = (id, conversationId, mediaType, createdAt, outputs) => ({
  version: 1,
  mediaType,
  id,
  conversationId,
  workflowId: mediaType === 'video' ? 'ltx-2-5' : 'krea-2',
  workflowName: mediaType === 'video' ? 'LTX 2.5' : 'Krea 2',
  prompt: 'une forêt la nuit',
  parameters: { seed: 7, steps: 8, cfg: 3.5 },
  provider: 'native',
  createdAt,
  outputs,
});

/** L'ancien dossier, tel que l'application d'avant le laissait (`dataDir` donné : history/ et output/ dedans). */
async function preparer(dossiers) {
  const donnees = dossiers.donnees,
    history = join(donnees, 'history'),
    output = join(donnees, 'output');
  await ecrire(join(donnees, 'projects.json'), [
    { id: 'inbox', name: 'Conversations' },
    { id: P, name: 'Film du juge' },
  ]);
  await ecrire(join(donnees, 'takes.json'), { version: 1, projects: { inbox: 1, [P]: 3 }, erased: { [P]: [9] } });
  await ecrire(join(donnees, 'preferences.json'), { saveHistory: true, watermark: 'eclipse', theme: 'jour' });
  // C1, dans le projet : une image jointe, puis une création (sa prise fait la couverture).
  await ecrire(
    join(history, C1, 'conversation.json'),
    fiche(
      C1,
      'Une forêt',
      P,
      [
        { role: 'user', content: [{ type: 'text', text: 'Une forêt la nuit, « été »' }, { type: 'image_url', image_url: { url: nomJointe } }] },
        {
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'appel_1', type: 'function', function: { name: 'create_image', arguments: '{"prompt":"une forêt"}' } }],
        },
        { role: 'tool', tool_call_id: 'appel_1', content: JSON.stringify({ run_id: R1 }) },
        { role: 'assistant', content: 'Voici deux images.', reasoning_seconds: 4 },
      ],
      { revision: 3, titled: true },
    ),
  );
  await ecrire(join(history, C1, nomJointe), jointe);
  await ecrire(
    join(history, C1, 'generated', R1, 'manifest.json'),
    manifeste(R1, C1, 'image', '2026-12-01T10:05:00.000Z', [
      sortie('image', 'a.png', 1, { width: 2, height: 3 }),
      sortie('image', 'b.png', 2, { width: 2, height: 3, favorite: true }),
    ]),
  );
  // Une création partie entière dans la corbeille des prises, sous son numéro.
  await ecrire(join(history, C1, 'corbeille-prises', `${L1}.json`), {
    version: 1,
    id: L1,
    conversationId: C1,
    runId: R2,
    indices: [0],
    project: P,
    deletedAt: new Date().toISOString(),
    record: manifeste(R2, C1, 'image', '2026-12-01T10:06:00.000Z', [sortie('image', 'c.png', 3)]),
  });
  // C2, sans projet : l'ancien nom fait par une création du Studio, une vidéo.
  await ecrire(
    join(history, C2, 'conversation.json'),
    fiche(C2, 'Studio · Image : un renard', 'inbox', [{ role: 'user', internal: true, content: 'Studio · Image : un renard' }], {
      createdAt: '2026-12-01T09:00:00.000Z',
    }),
  );
  await ecrire(
    join(history, C2, 'generated', R3, 'manifest.json'),
    manifeste(R3, C2, 'video', '2026-12-01T09:05:00.000Z', [sortie('video', 'd.mp4', 1)]),
  );
  // C3, à la corbeille depuis peu.
  await ecrire(join(history, '.corbeille', C3, 'conversation.json'), fiche(C3, 'Jetée', 'inbox', [{ role: 'user', content: 'à jeter' }]));
  await ecrire(join(history, '.corbeille', C3, 'corbeille.json'), {
    id: C3,
    title: 'Jetée',
    projectId: 'inbox',
    messages: 1,
    takes: 0,
    saved: true,
    reason: 'user',
    deletedAt: new Date().toISOString(),
  });
  // C4 : son nom coupé à 120 unités au milieu d'un émoji (`slice`), que `JSON.stringify` écrit `\\ud83c` ; et un prompt
  // coupé de même dans les paramètres d'un appel. Node relit ce fichier ; la reprise le gardait pour abîmé.
  const coupe = ('a'.repeat(119) + '🎬').slice(0, 120);
  await ecrire(
    join(history, C4, 'conversation.json'),
    fiche(C4, coupe, 'inbox', [
      { role: 'user', content: coupe + '🎬 et la suite' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'appel_4', type: 'function', function: { name: 'create_image', arguments: JSON.stringify({ prompt: 'un renard ' + '🦊'.slice(0, 1) }) } }],
      },
      { role: 'tool', tool_call_id: 'appel_4', content: JSON.stringify({ error: 'arrêtée' }) },
    ], { createdAt: '2026-12-01T08:00:00.000Z' }),
  );
  for (const nom of ['a.png', 'b.png', 'c.png']) await ecrire(join(output, 'image', nom), png(nom));
  await ecrire(join(output, 'video', 'd.mp4'), Buffer.from('\0\0\0\x18ftypmp42vidéo'));
}

/** Le fichier d'une prise effacé à la main, dans le dossier des sorties du serveur joué (l'ancien ou sa reprise). */
const effacerALaMain = nom => environnement => ({
  nom: `fichier ${nom} effacé à la main`,
  pause: 1,
  avant: () =>
    Promise.all(
      [environnement.dossiers.donnees, environnement.dossiers.nouvelles].map(dossier =>
        rm(join(dossier, 'output', 'image', nom), { force: true }),
      ),
    ),
});

export default {
  nom: 'reprise',
  preparation: preparer,
  etapes: [
    { chemin: '/api/projects' },
    { chemin: '/api/history', garder: { apercu: r => r.conversations.find(c => c.id === C1).previewUrl } },
    { chemin: `/api/history/${C1}`, garder: { vue: r => r.messages[0].content[1].view } },
    { chemin: `/api/history/${C2}` },
    { nom: 'le nom coupé au milieu d’un émoji', chemin: `/api/history/${C4}` },
    { chemin: '/api/history/trash' },
    { chemin: '{{apercu}}' },
    { chemin: '{{vue}}' },
    { chemin: `/api/gallery/${C1}?images=0` },
    { chemin: `/api/gallery/${C1}/${R1}` },
    { chemin: `/api/gallery/${C1}/${R1}/1` },
    { chemin: `/api/gallery/${C1}/${R2}` },
    { chemin: '/api/library?images=0' },
    { chemin: `/api/project-gallery/${P}?images=0` },
    { chemin: '/api/takes/conversations' },
    { chemin: `/api/takes/preview?project=inbox&conversation=${C1}` },
    { methode: 'POST', chemin: '/api/gallery/mark', corps: { conversationId: C1, id: R1, index: 0, opinion: 'like' } },
    // Le numéro des prises d'une conversation qui change de projet : ceux qui suivent dans « Sans projet ».
    { methode: 'POST', chemin: '/api/projects/move', corps: { id: C1, projectId: 'inbox' } },
    { chemin: '/api/library?images=0' },
    { methode: 'POST', chemin: '/api/history/save', corps: { id: C1, revision: 1, messages: [{ role: 'user', content: 'périmée' }] } },
    // Une prise seule à la corbeille, puis rendue, puis la création d'avant effacée pour de bon.
    { methode: 'POST', chemin: '/api/studio/delete', corps: { conversationId: C1, id: R1, outputIndex: 1 } },
    { chemin: '/api/history/trash', garder: { lot: r => r.takes.find(t => t.takes.length === 1 && t.workflowName === 'Krea 2' && t.id !== L1).id } },
    { methode: 'POST', chemin: '/api/takes/restore', corps: { conversationId: C1, id: '{{lot}}' } },
    { methode: 'POST', chemin: '/api/takes/erase', corps: { conversationId: C1, id: L1 } },
    { methode: 'POST', chemin: '/api/takes/erase', corps: { conversationId: C1, id: L1, confirm: true } },
    { chemin: `/api/gallery/${C1}/${R2}` },
    { chemin: '/api/history/trash' },
    effacerALaMain('b.png'),
    { chemin: '/api/library?images=0' },
    { chemin: `/api/gallery/${C1}?images=0` },
    // La conversation à la corbeille, effacée pour de bon ; la jetée rendue.
    { methode: 'POST', chemin: '/api/history/delete', corps: { id: C2, confirm: true, reason: 'studio-empty' } },
    { methode: 'POST', chemin: '/api/history/delete', corps: { id: C2, confirm: true } },
    { methode: 'POST', chemin: '/api/history/erase', corps: { id: C2, confirm: true } },
    { methode: 'POST', chemin: '/api/history/restore', corps: { id: C3 } },
    { chemin: '/api/history' },
    { chemin: '/api/history/trash' },
    { methode: 'POST', chemin: '/api/projects/delete', corps: { id: P, confirm: true } },
    { chemin: '/api/projects' },
    { methode: 'POST', chemin: '/api/preferences', corps: { saveHistory: false } },
    { chemin: '/api/history' },
    { chemin: '/api/library?images=0' },
  ],
};
