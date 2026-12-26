// Les coupures de la boucle de l'agent, sur le serveur Rust : la page fermée au milieu d'une réponse (le tour va à sa
// fin sans elle), deux onglets sur la même conversation, la conversation enregistrée par la page pendant la réponse, le
// serveur tué net au milieu d'une réponse puis pendant une question, et relancé sur le même dossier. Rien de perdu,
// rien de fait deux fois (le faux modèle compte ce qu'il reçoit).
//
//   node rust/juge/coupures.mjs [--nouveau <axolithe>]
// AXOLITHE_JUGE_MODELES : un dossier de modèles où les workflows livrés trouvent leurs fichiers (lu seulement) ; sans lui,
// les coupures d'une création sont passées. Le faux moteur Python fait chaque image : la carte n'est pas touchée.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demarrer, demander, navigateur, navigateurPresent, preparer } from './serveurs.mjs';
import { lancerCloud } from './faux/cloud.mjs';

const ici = dirname(fileURLToPath(import.meta.url)),
  rust = join(ici, '..'),
  depot = join(rust, '..'),
  EXE = process.platform === 'win32' ? '.exe' : '';
const args = process.argv.slice(2),
  axolithe = args.includes('--nouveau') ? args[args.indexOf('--nouveau') + 1] : join(rust, 'target', 'debug', 'axolithe' + EXE),
  // À côté du programme : le dossier de compilation peut être ailleurs (CARGO_TARGET_DIR).
  relais = join(dirname(axolithe), 'axolithe-juge-relais' + EXE);
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const resultats = [];
const verifier = (nom, vrai, detail = '') => {
  resultats.push({ nom, vrai: Boolean(vrai) });
  console.log(`${vrai ? 'oui' : 'NON'} · ${nom}${detail ? ' · ' + detail : ''}`);
};

/** Le serveur Rust relancé sur un dossier déjà repris (sans nouvelle reprise). */
async function relancer(dossiers, port = 0) {
  const processus = spawn(
    axolithe,
    ['serve', '--port', String(port), '--data-dir', dossiers.nouvelles, '--models-dir', dossiers.modeles, '--public-dir', join(depot, 'public')],
    { cwd: depot, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'warn', AXOLITHE_CONFIGURATION: dossiers.racine, AXOLITHE_COFFRE: 'memoire', AXOLITHE_FOURNISSEURS: cloud.base } },
  );
  const url = await new Promise((ok, non) => {
    let dit = '';
    const lire = morceau => {
      dit += morceau;
      const trouve = dit.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (trouve) ok(trouve[0]);
    };
    processus.stdout.on('data', lire);
    processus.stderr.on('data', lire);
    // AXOLITHE_JUGE_BAVARD : ce que le serveur relancé dit, pour comprendre une vérification ratée.
    if (process.env.AXOLITHE_JUGE_BAVARD) processus.stderr.on('data', morceau => process.stderr.write(morceau));
    processus.once('exit', code => non(new Error('arrêté : ' + code)));
  });
  const bref = JSON.parse((await demander(url, { chemin: '/api/bootstrap?brief=1' })).corps.toString('utf8'));
  const fini = new Promise(ok => processus.once('exit', ok));
  return {
    url,
    jeton: bref.token,
    async tuer() {
      processus.kill('SIGKILL');
      await fini;
    },
  };
}

function client(serveur) {
  const entetes = { Authorization: 'Bearer ' + serveur.jeton, 'Content-Type': 'application/json' };
  const lire = async (chemin, corps) => {
    const reponse = await demander(serveur.url, {
      methode: corps === undefined ? 'GET' : 'POST',
      chemin,
      entetes,
      corps: corps === undefined ? null : JSON.stringify(corps),
    });
    return { statut: reponse.statut, corps: JSON.parse(reponse.corps.toString('utf8') || 'null') };
  };
  return {
    lire,
    tour: (conversation, mots) =>
      lire('/api/tours', { conversationId: conversation, project: 'inbox', message: { role: 'user', content: mots } }),
    async attendre(id, etats, delai = 30000) {
      for (const fin = Date.now() + delai; Date.now() < fin; await pause(150)) {
        const vue = (await lire(`/api/tours/${id}`)).corps;
        if (etats.includes(vue?.etat)) return vue;
      }
      throw new Error(`le tour ${id} n’est jamais arrivé à ${etats}`);
    },
  };
}

/** Les demandes du chat qu'un faux modèle a reçues, dans l'ordre : elles seules offrent des outils. Le reste n'en est pas (un
    message d'essai mis en forme quand le moteur s'ouvre, les petites questions de la mémoire). */
const demandesDuChat = async journal => {
  const dossier = join(journal, 'llama'),
    noms = (await readdir(dossier).catch(() => [])).sort(),
    recues = (await Promise.all(noms.map(nom => readFile(join(dossier, nom), 'utf8')))).map(texte => JSON.parse(texte).corps);
  return recues.filter(corps => corps && JSON.parse(corps).tools?.length);
};
const recus = async dossiers => (await demandesDuChat(dossiers.journal)).length;
const uuid = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const numero = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const racine = await mkdtemp(join(process.env.AXOLITHE_JUGE_TEMP || tmpdir(), 'coupures-'));
const dossiers = await preparer(join(racine, 'travail'), 'moteurs', { relais, faux: join(ici, 'faux') });
const MODELES = process.env.AXOLITHE_JUGE_MODELES ?? '';
if (MODELES) {
  const reglages = join(dossiers.donnees, 'generation.json');
  // Le tokenizer du repérage de SCAIL-2 (le remplacement d'un personnage, cas 23-26) dans un dossier à part : les
  // modèles de l'utilisateur ne l'ont pas toujours, le faux moteur ne le lit pas (celui de CLIP en petit).
  const tokenizers = join(racine, 'tokenizers'),
    clip = join(tokenizers, 'clip_tokenizer');
  await mkdir(clip, { recursive: true });
  for (const [nom, contenu] of [
    ['merges.txt', '#version: 0.2\ni n\n'],
    ['special_tokens_map.json', '{"bos_token":"<|startoftext|>","eos_token":"<|endoftext|>"}'],
    ['tokenizer_config.json', '{"model_max_length":77}'],
    ['vocab.json', '{"in</w>":0,"<|startoftext|>":49406,"<|endoftext|>":49407}'],
  ])
    await writeFile(join(clip, nom), contenu);
  await writeFile(
    reglages,
    JSON.stringify({ ...JSON.parse(await readFile(reglages, 'utf8')), modelsDir: MODELES, tokenizerRoot: tokenizers }),
  );
}
// Un modèle qui voit : un projecteur (factice) à côté de lui.
{
  const config = join(dossiers.donnees, 'config.json'),
    projecteur = join(dossiers.modeles, 'LLMs', 'Juge', 'mmproj-juge.gguf');
  await writeFile(projecteur, Buffer.from('GGUF\x03\0\0\0'));
  await writeFile(config, JSON.stringify({ ...JSON.parse(await readFile(config, 'utf8')), projectorPath: projecteur }));
}
// Le faux service des créations cloud (Runware) : une vidéo y reste « processing » trois suivis (de quoi l'arrêter).
const cloud = await lancerCloud(dossiers.journal, { polls: 3 });
let serveur = await demarrer(dossiers, { depot, axolithe, fournisseurs: cloud.base });
let api = client(serveur);
await api.lire('/api/start', {});

// 1. La page fermée au milieu d'une réponse : personne ne suit le tour, il va à sa fin et la conversation est gardée.
{
  const conversation = uuid(1);
  const { corps: tour } = await api.tour(conversation, 'Réponds lentement. {{lent:8}}');
  const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
  const lue = (await api.lire(`/api/history/${conversation}`)).corps;
  verifier('page fermée pendant une réponse : le tour va à sa fin', fin.etat === 'fini');
  verifier('… et la réponse entière est gardée', lue.messages?.at(-1)?.content === Array.from({ length: 8 }, (_, i) => `mot${i} `).join(''));
}

// 2. Deux onglets : le second ne lance pas un second tour, son message attend et il suit celui qui tourne.
{
  const conversation = uuid(2);
  const { corps: tour } = await api.tour(conversation, 'Encore lentement. {{lent:12}}');
  await api.attendre(tour.id, ['modele']);
  const second = await api.tour(conversation, 'Un autre message, d’un second onglet.');
  verifier('deux onglets : le second message attend tant que le tour tourne', second.statut === 202 && Boolean(second.corps?.enAttente), `${second.statut} ${JSON.stringify(second.corps).slice(0, 120)}`);
  const suivi = (await api.lire(`/api/tours?conversation=${conversation}`)).corps;
  verifier('… et le second onglet trouve le tour à suivre', suivi?.tour?.id === tour.id);
  await api.attendre(tour.id, ['fini']);
}

// 2 bis. Une fenêtre enregistre la conversation pendant la réponse, avec la révision que le fil lui a dite : refusé, elle la
// relira. Le tour l'écrit seul, la réponse gardée, et il finit.
{
  const conversation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const { corps: tour } = await api.tour(conversation, 'Lentement, puis ailleurs. {{lent:8}}');
  await api.attendre(tour.id, ['modele']);
  const avant = (await api.lire(`/api/history/${conversation}`)).corps;
  const ecrite = await api.lire('/api/history/save', {
    id: conversation,
    messages: avant.messages,
    incomplete: true,
    instructions: '',
    projectId: 'inbox',
    revision: avant.revision,
  });
  const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
  const lue = (await api.lire(`/api/history/${conversation}`)).corps;
  const dit = lue.messages?.at(-1)?.content ?? '';
  verifier('la conversation enregistrée ailleurs pendant la réponse : le tour finit', ecrite.statut === 409 && ecrite.corps?.stale === true && fin.etat === 'fini', `${ecrite.statut} ${fin.etat} ${fin.fin?.erreur ?? ''}`);
  verifier('… la réponse entière gardée, rien n’attend', lue.incomplete === false && dit === Array.from({ length: 8 }, (_, i) => `mot${i} `).join(''), JSON.stringify(dit.slice(0, 30)));
}

// 2 ter. Supprimée ou déplacée d'une autre fenêtre juste après l'envoi (son tour est reçu, le modèle pas encore demandé) :
// refusé, comme pendant la réponse. La conversation revenait à la fin du tour.
{
  const conversation = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const { corps: tour } = await api.tour(conversation, 'Lentement encore. {{lent:4}}');
  const refus = [];
  for (const [chemin, corps] of [
    ['/api/history/delete', { id: conversation, confirm: true }],
    ['/api/history/clear', { confirm: true }],
    ['/api/projects/move', { id: conversation, projectId: 'inbox' }],
  ])
    refus.push((await api.lire(chemin, corps)).statut);
  const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
  verifier('supprimée ou déplacée juste après l’envoi : refusé, la réponse se finit', refus.join() === '409,409,409' && fin.etat === 'fini', `${refus} ${fin.etat}`);
  const apres = await api.lire('/api/history/delete', { id: conversation, confirm: true });
  verifier('… puis elle se supprime, et ne revient pas', apres.statut === 200 && (await api.lire(`/api/history/${conversation}`)).statut === 404, String(apres.statut));
}

// 3. Le serveur tué net au milieu d'une réponse, puis relancé : ce qui était reçu est gardé, rien n'est redemandé.
{
  const conversation = uuid(3);
  const { corps: tour } = await api.tour(conversation, 'Très lentement. {{lent:60}}');
  await api.attendre(tour.id, ['modele']);
  await pause(2500);
  const avant = await recus(dossiers);
  await serveur.tuer();
  serveur = await relancer(dossiers);
  api = client(serveur);
  const vue = (await api.lire(`/api/tours/${tour.id}`)).corps;
  const lue = (await api.lire(`/api/history/${conversation}`)).corps;
  const dit = lue.messages?.at(-1)?.content ?? '';
  verifier('serveur tué pendant une réponse : le tour est dit interrompu', vue?.etat === 'interrompu', vue?.etat);
  verifier('… ce qui était reçu est gardé', lue.messages?.at(-1)?.role === 'assistant' && /^mot0 mot1 /.test(dit), JSON.stringify(dit.slice(0, 30)));
  verifier('… la conversation n’attend rien', lue.incomplete === false);
  await pause(1500);
  verifier('… et le modèle n’est pas redemandé', (await recus(dossiers)) === avant, `${avant} → ${await recus(dossiers)}`);
}

// 4. Le serveur tué pendant qu'une question attend l'utilisateur : après la relance, elle attend encore ; sa réponse
// donnée, le modèle reprend.
{
  const conversation = uuid(4);
  await api.lire('/api/start', {});
  const mots =
    'Sur [Prise 1] et [Prise 2] : {{appel:confirm_remarks:{"items":[{"take":1,"understood":"plus clair"},{"take":2,"understood":"plus sombre"}]}}}';
  const { corps: tour } = await api.tour(conversation, mots);
  const attente = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
  verifier('une question sur des prises attend l’utilisateur', attente.etat === 'attente', attente.etat);
  const deplacee = await api.lire('/api/projects/move', { id: conversation, projectId: 'inbox' });
  verifier('… et la conversation ne se déplace pas pendant ce temps', deplacee.statut === 409 && JSON.stringify(deplacee.corps).includes('avant de la déplacer'), JSON.stringify(deplacee.corps));
  const avant = await recus(dossiers);
  await serveur.tuer();
  serveur = await relancer(dossiers);
  api = client(serveur);
  const reprise = (await api.lire(`/api/tours/${tour.id}`)).corps;
  verifier('serveur tué pendant la question : elle attend encore', reprise?.etat === 'attente', reprise?.etat);
  const dit = { status: 'validated', items: [{ take: 1, understood: 'plus clair' }] };
  const reponse = await api.lire(`/api/tours/${tour.id}/reponse`, { said: dit });
  verifier('… sa réponse est reçue', reponse.statut === 200, JSON.stringify(reponse.corps).slice(0, 80));
  const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
  const lue = (await api.lire(`/api/history/${conversation}`)).corps;
  const roles = (lue.messages ?? []).map(m => m.role).join(',');
  verifier('… le modèle reprend une fois, et la conversation a tout', fin.etat === 'fini' && roles === 'user,assistant,tool,assistant', `${fin.etat} ${roles}`);
  verifier('… une seule demande de plus au modèle', (await recus(dossiers)) === avant + 1, `${avant} → ${await recus(dossiers)}`);
}

// Les créations : la page fermée pendant une création, une série, une proposition ; le serveur tué avant l'accord,
// pendant la création, juste après le fichier, entre deux images d'une série. Rien de perdu, rien créé deux fois.
const DETAILS =
  'shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation';
const image = (prompt, serie) =>
  `{{appel:create_image:${JSON.stringify({ prompt: prompt + ', ' + DETAILS, ...(serie ? { series: serie } : {}) })}}}`;
const prises = async conversation => {
  const lue = (await api.lire(`/api/gallery/${conversation}`)).corps;
  return (lue?.runs ?? []).flatMap(run => run.outputs ?? []).filter(sortie => !sortie.removed).length;
};
const resultat = async conversation => {
  const lue = (await api.lire(`/api/history/${conversation}`)).corps;
  const dernier = [...(lue?.messages ?? [])].reverse().find(m => m.role === 'tool');
  try {
    return JSON.parse(dernier?.content ?? 'null') ?? {};
  } catch {
    return {};
  }
};
const pret = async () => {
  for (let essai = 0; essai < 150; essai++) {
    if ((await api.lire('/api/status')).corps?.runner?.state === 'ready') return;
    await pause(200);
  }
};
const seules = on => api.lire('/api/auto-launch', { fournisseur: 'local', niveau: on ? 'tout-autoriser' : 'demander' });
const finDeCreation = async () => {
  for (let essai = 0; essai < 600; essai++) {
    const job = (await api.lire('/api/tools/job')).corps;
    if (!job || (['done', 'error', 'cancelled'].includes(job.state) && !job.blocked)) return job;
    await pause(200);
  }
  return null;
};
if (!MODELES) console.log('AXOLITHE_JUGE_MODELES manque : les coupures des créations sont passées.');
else {
  await api.lire('/api/start', {});
  await pret();
  // 5. La page fermée pendant une création : partie seule (« Lancer seules »), personne ne suit, elle se fait.
  {
    await seules(true);
    const conversation = uuid(5);
    const { corps: tour } = await api.tour(conversation, 'Une image lente. ' + image('LENT-JUGE A red fox in the snow'));
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 90000);
    const dit = await resultat(conversation);
    verifier('page fermée pendant une création : elle se fait, son résultat est écrit', fin.etat === 'fini' && dit.status === 'success', `${fin.etat} ${dit.status}`);
    verifier('… une seule prise', (await prises(conversation)) === 1, String(await prises(conversation)));
  }
  // 6. La page fermée pendant une série de trois : chaque image se fait, une fois.
  {
    const conversation = uuid(6);
    const { corps: tour } = await api.tour(
      conversation,
      'Trois variantes. ' + image('A lighthouse at dusk', ['A lighthouse at noon, ' + DETAILS, 'A lighthouse at night, ' + DETAILS]),
    );
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 120000);
    const dit = await resultat(conversation);
    verifier('page fermée pendant une série : les trois images', fin.etat === 'fini' && dit.made === 3 && dit.asked === 3, `${fin.etat} ${dit.made}/${dit.asked}`);
    verifier('… trois prises, pas une de plus', (await prises(conversation)) === 3, String(await prises(conversation)));
  }
  await seules(false);
  // 7. La page fermée pendant une proposition : elle attend « Générer », même longtemps, puis se fait.
  {
    const conversation = uuid(7);
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('A small wooden house by a lake'));
    const attente = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    await pause(4000);
    const encore = (await api.lire(`/api/tours/${tour.id}`)).corps;
    verifier('page fermée pendant une proposition : elle attend', attente.etat === 'attente' && encore.etat === 'attente' && encore.attente?.requestId, encore.etat);
    const parti = await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: encore.attente.requestId, permission: 'once' });
    verifier('… « Générer » la lance', parti.statut === 202 && parti.corps?.id, String(parti.statut));
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
    verifier('… elle se fait et le tour finit', fin.etat === 'fini' && (await prises(conversation)) === 1, fin.etat);
  }
  // 8. Le serveur tué avant l'accord : la proposition est encore là après la relance (un jeton neuf), et se fait.
  {
    const conversation = uuid(8);
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('A black cat on a windowsill'));
    const avant = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    await serveur.tuer();
    serveur = await relancer(dossiers);
    api = client(serveur);
    await api.lire('/api/start', {});
    await pret();
    let apres = null;
    for (let essai = 0; essai < 300 && (!apres?.attente?.requestId || apres.attente.requestId === avant.attente?.requestId); essai++) {
      apres = (await api.lire(`/api/tours/${tour.id}`)).corps;
      await pause(200);
    }
    verifier('serveur tué avant l’accord : la proposition attend encore', apres?.etat === 'attente' && apres.attente?.requestId && apres.attente.requestId !== avant.attente?.requestId, apres?.etat);
    await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: apres.attente.requestId, permission: 'once' });
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
    verifier('… acceptée après la relance, elle se fait une fois', fin.etat === 'fini' && (await prises(conversation)) === 1, `${fin.etat} ${await prises(conversation)}`);
  }
  // 9. Le serveur tué pendant la création (avant son fichier) : rien n'est rangé, rien n'est refait, le tour finit.
  {
    await seules(true);
    const conversation = uuid(9);
    const { corps: tour } = await api.tour(conversation, 'Une image lente. ' + image('LENT-JUGE A field of sunflowers'));
    for (let essai = 0; essai < 100 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
    await pause(1500);
    await serveur.tuer();
    serveur = await relancer(dossiers);
    api = client(serveur);
    await pause(3000);
    const vue = (await api.lire(`/api/tours/${tour.id}`)).corps;
    const lue = (await api.lire(`/api/history/${conversation}`)).corps;
    verifier('serveur tué pendant la création : le tour est fini', ['interrompu', 'fini'].includes(vue?.etat), vue?.etat);
    verifier('… aucune prise, et rien de refait', (await prises(conversation)) === 0 && (await api.lire('/api/tools/job')).corps?.state !== 'generating', String(await prises(conversation)));
    verifier('… la conversation n’attend rien', lue?.incomplete === false, String(lue?.incomplete));
  }
  // 10. Le serveur tué juste après le fichier : la prise est rangée au lancement, retrouvée par son appel.
  {
    await api.lire('/api/start', {});
    await pret();
    const conversation = uuid('a');
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('APRES-FICHIER-JUGE A mountain at sunrise'));
    for (let essai = 0; essai < 150 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
    await pause(3000);
    await serveur.tuer();
    serveur = await relancer(dossiers);
    api = client(serveur);
    await pause(3000);
    const vue = (await api.lire(`/api/tours/${tour.id}`)).corps;
    const dit = await resultat(conversation);
    verifier('serveur tué juste après le fichier : la prise est retrouvée', (await prises(conversation)) === 1 && dit.status === 'success', `${await prises(conversation)} ${dit.status}`);
    verifier('… et le tour finit proprement', vue?.etat === 'fini', vue?.etat);
  }
  // 11. Le serveur tué entre deux images d'une série : les images faites sont gardées, la série dite interrompue.
  {
    await api.lire('/api/start', {});
    await pret();
    const conversation = uuid('b');
    const { corps: tour } = await api.tour(
      conversation,
      'Trois variantes. ' + image('A river at dawn', ['LENT-JUGE A river at noon, ' + DETAILS, 'A river at night, ' + DETAILS]),
    );
    for (let essai = 0; essai < 300 && (await prises(conversation)) < 1; essai++) await pause(200);
    await pause(1500);
    await serveur.tuer();
    serveur = await relancer(dossiers);
    api = client(serveur);
    await pause(3000);
    const vue = (await api.lire(`/api/tours/${tour.id}`)).corps;
    const dit = await resultat(conversation);
    const faites = await prises(conversation);
    verifier('serveur tué entre deux images : la première est gardée', faites >= 1 && faites <= 2, String(faites));
    verifier('… la série est dite interrompue, et le tour fini', ['fini', 'interrompu'].includes(vue?.etat) && (dit.made ?? 0) === faites && dit.asked === 3, `${vue?.etat} ${dit.made}/${dit.asked}`);
    await pause(4000);
    verifier('… rien n’est refait après la relance', (await prises(conversation)) === faites, String(await prises(conversation)));
  }
  // 12. « Générer » puis « Refuser » d'une carte d'avant (restée dans un autre onglet) : la proposition qui attend
  // n'est ni lancée avec cet accord, ni refusée.
  {
    await api.lire('/api/start', {});
    await pret();
    await seules(false);
    const conversation = uuid('c');
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('A small boat on a calm sea'));
    await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    const genere = await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: 'une-carte-d-avant', permission: 'once' });
    await pause(3000);
    const apres = (await api.lire(`/api/tours/${tour.id}`)).corps;
    verifier('« Générer » d’une carte d’avant est refusé', genere.statut === 409 && genere.corps?.code === 'appel-expire', String(genere.statut));
    verifier('… la proposition attend encore, rien n’est créé', apres?.etat === 'attente' && (await prises(conversation)) === 0, apres?.etat);
    const refuse = await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: 'une-carte-d-avant' });
    const encore = (await api.lire(`/api/tours/${tour.id}`)).corps;
    verifier('« Refuser » d’une carte d’avant ne refuse pas celle qui attend', refuse.statut === 409 && encore?.etat === 'attente', `${refuse.statut} ${encore?.etat}`);
    await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: encore.attente.requestId });
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
    verifier('… la sienne la refuse', fin.etat === 'fini' && (await prises(conversation)) === 0, fin.etat);
  }
  // 13. Le modèle de chat arrêté, une image faite dans le Studio (le moteur des créations garde ses modèles sur la
  // carte) : le message suivant fait rendre la carte avant de démarrer le modèle, comme `/api/start` (`yieldGpu`).
  {
    const liberations = async () => {
      let nombre = 0;
      for (const nom of await readdir(join(dossiers.journal, 'python')).catch(() => []))
        if (JSON.parse(await readFile(join(dossiers.journal, 'python', nom), 'utf8')).method === 'release') nombre++;
      return nombre;
    };
    await api.lire('/api/stop', {});
    await pause(1500);
    const conversation = uuid('d');
    const proposee = (
      await api.lire('/api/tools/action', { name: 'create_image', conversationId: conversation, studio: true, arguments: { prompt: 'A red bicycle, ' + DETAILS, seed: 3 } })
    ).corps;
    await api.lire('/api/tools/execute', { requestId: proposee?.requestId, approvalToken: proposee?.approvalToken, permission: 'once', studio: true });
    await finDeCreation();
    const avant = await liberations();
    const { corps: tour } = await api.tour(uuid('e'), 'Bonjour.');
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
    const apres = await liberations();
    verifier('le modèle de chat démarré par un tour : la carte rendue d’abord', fin.etat === 'fini' && apres === avant + 1, `${fin.etat} ${avant} → ${apres}`);
  }
  // 14. Un message pendant une création : sa réponse commence, attend que la carte soit rendue, puis se fait.
  {
    await api.lire('/api/start', {});
    await pret();
    await seules(true);
    const { corps: tour } = await api.tour(uuid('f'), 'Une image lente. ' + image('LENT-JUGE A field of tulips'));
    for (let essai = 0; essai < 100 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
    const pendant = await api.tour(uuid('0'), 'Bonjour pendant la création.');
    const enPause = (await api.lire(`/api/tours?conversation=${uuid('0')}`)).corps?.tour?.etat;
    verifier('un message pendant une création est reçu, et attend', pendant.statut === 202 && enPause !== 'fini', `${pendant.statut} ${enPause}`);
    await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 90000);
    const reprise = await api.attendre(pendant.corps?.id, ['fini', 'echec', 'interrompu'], 90000);
    verifier('… et se fait une fois la carte rendue', reprise.etat === 'fini', reprise.etat);
    await seules(false);
  }
  // 32-37. La file au serveur : une création à la fois, page fermée ; en pause, retirée, ratée ; le serveur tué ne perd
  // rien, ne refait rien, n'en lance pas deux ; une création du Chat y a sa place.
  const file = async () => (await api.lire('/api/file')).corps ?? {};
  const etats = async () => ((await file()).elements ?? []).map(e => e.etat).join();
  const enFile = (conversation, prompt) =>
    api.lire('/api/file', { name: 'create_image', arguments: { prompt: prompt + ', ' + DETAILS }, conversationId: conversation, project: 'inbox' });
  const fileFinie = async (delai = 90000) => {
    for (const fin = Date.now() + delai; Date.now() < fin; await pause(200)) if (!/attend|encours/.test(await etats())) return true;
    return false;
  };
  const seCree = async () => {
    for (let essai = 0; essai < 200 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
    await pause(1200);
  };
  const tuer = async () => {
    await serveur.tuer();
    serveur = await relancer(dossiers);
    api = client(serveur);
  };
  const demandees = async mot => {
    let nombre = 0;
    for (const nom of await readdir(join(dossiers.journal, 'python')).catch(() => [])) {
      const { method, params } = JSON.parse(await readFile(join(dossiers.journal, 'python', nom), 'utf8'));
      if (method === 'generate' && String(params?.parameters?.prompt ?? '').includes(mot)) nombre++;
    }
    return nombre;
  };
  {
    const [un, deux, trois] = [numero(20), numero(21), numero(22)];
    const ajoutee = await enFile(un, 'LENT-JUGE A green lantern');
    await enFile(deux, 'A yellow lantern');
    const { corps: derniere } = await enFile(trois, 'A purple lantern');
    await seCree();
    const pendant = await etats();
    await api.lire('/api/file/retirer', { id: derniere?.element?.id });
    const apres = await etats();
    verifier('la file : la première se crée, les autres attendent, une se retire', ajoutee.statut === 202 && pendant === 'encours,attend,attend' && apres === 'encours,attend', `${ajoutee.statut} ${pendant} → ${apres}`);
    const vide = await fileFinie();
    verifier('… page fermée, elles se font l’une après l’autre, une fois', vide && (await prises(un)) === 1 && (await prises(deux)) === 1 && (await demandees('lantern')) === 2, `${await etats()} ${await demandees('lantern')}`);
    verifier('… chacune écrite dans sa conversation', (await resultat(un)).status === 'success' && (await resultat(deux)).status === 'success' && (await api.lire(`/api/history/${trois}`)).statut === 404);
  }
  {
    const [un, deux] = [numero(23), numero(24)];
    await api.lire('/api/file/pause', { pause: true });
    await enFile(un, 'A copper kettle');
    await enFile(deux, 'A silver kettle');
    await pause(2500);
    const avant = await etats();
    await tuer();
    await pause(2500);
    const relancee = await file();
    verifier('la file en pause ne part pas, et le reste après un arrêt brutal', avant === 'attend,attend' && relancee.pause === true && (await etats()) === 'attend,attend' && (await demandees('kettle')) === 0, `${avant} ${relancee.pause}`);
    await api.lire('/api/file/pause', { pause: false });
    const vide = await fileFinie();
    verifier('… reprise, elle se fait, le moteur juste relancé', vide && (await prises(un)) === 1 && (await prises(deux)) === 1, await etats());
  }
  {
    const [un, deux] = [numero(25), numero(26)];
    await enFile(un, 'LENT-JUGE A stone bridge');
    await enFile(deux, 'A wooden bridge');
    await seCree();
    await tuer();
    const vide = await fileFinie();
    verifier('serveur tué pendant une création de la file : elle repart seule, une prise chacune', vide && (await prises(un)) === 1 && (await prises(deux)) === 1 && (await etats()) === '', `${await prises(un)} ${await prises(deux)} « ${await etats()} »`);
    verifier('… sans ligne « ratée » dans sa conversation', (await resultat(un)).status === 'success' && !(await api.lire(`/api/history/${un}`)).corps?.echec, (await resultat(un)).status);
  }
  {
    const un = numero(27);
    await enFile(un, 'APRES-FICHIER-JUGE A glass tower');
    await seCree();
    await pause(1500);
    await tuer();
    await pause(4000);
    verifier('serveur tué juste après le fichier : la prise est là, rien n’est refait', (await prises(un)) === 1 && (await demandees('glass tower')) === 1 && (await etats()) === '', `${await prises(un)} ${await demandees('glass tower')} « ${await etats()} »`);
  }
  {
    const un = numero(28);
    await enFile(un, 'LENT-JUGE A paper boat');
    await seCree();
    await tuer();
    await seCree();
    await tuer();
    await pause(4000);
    const [ligne] = (await file()).elements ?? [];
    verifier('coupée deux fois : elle n’est pas relancée sans fin, la file le dit', ligne?.etat === 'echec' && Boolean(ligne.erreur) && (await demandees('paper boat')) === 2, `${ligne?.etat} ${await demandees('paper boat')} ${ligne?.erreur}`);
    await api.lire('/api/file/relancer', { id: ligne?.id });
    const vide = await fileFinie();
    verifier('… relancée à la main, elle se fait', vide && (await prises(un)) === 1 && (await etats()) === '', await etats());
  }
  {
    // Arrêtée, ou Axolithe fermé, pendant que le moteur la vérifie : jamais « ratée ».
    const [arretee, fermee, duChat] = [numero(120), numero(121), numero(122)];
    const verifiee = async () => {
      for (let essai = 0; essai < 200; essai++) {
        const job = (await api.lire('/api/tools/job')).corps;
        if (job?.state === 'checking') return job.id;
        await pause(50);
      }
      return '';
    };
    await enFile(arretee, 'VÉRIFIE-LENT-JUGE A tin drum');
    await api.lire('/api/tools/cancel', { jobId: await verifiee() });
    const partie = await fileFinie(10000);
    verifier('arrêtée pendant la vérification du moteur : elle quitte la file sans échec', partie && (await etats()) === '' && (await resultat(arretee)).status === 'cancelled', `« ${await etats()} » ${(await resultat(arretee)).status}`);
    await seules(true);
    const { corps: tour } = await api.tour(duChat, 'Une image. ' + image('VÉRIFIE-LENT-JUGE A brass drum'));
    await api.lire('/api/tools/cancel', { jobId: await verifiee() });
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
    await seules(false);
    verifier('… celle d’une réponse du Chat aussi : la réponse finit', fin.etat === 'fini' && (await resultat(duChat)).status === 'cancelled', `${fin.etat} ${(await resultat(duChat)).status}`);
    await enFile(fermee, 'VÉRIFIE-LENT-JUGE A copper drum');
    await verifiee();
    await api.lire('/api/shutdown', {});
    await tuer();
    await pret();
    const vide = await fileFinie();
    verifier('Axolithe fermé pendant la vérification : elle repart seule, une prise', vide && (await etats()) === '' && (await prises(fermee)) === 1, `« ${await etats()} » ${await prises(fermee)}`);
    // « Refaire » pendant qu'une autre se fait : elle se propose, la file la mettra à la suite.
    const [prise] = (await api.lire(`/api/gallery/${fermee}`)).corps?.runs ?? [];
    await enFile(numero(123), 'LENT-JUGE A wooden drum');
    await seCree();
    const refaite = await api.lire('/api/tools/remake', { conversationId: fermee, id: prise?.id, project: 'inbox' });
    const suite = await api.lire('/api/file', { requestId: refaite.corps?.requestId, approvalToken: refaite.corps?.approvalToken, trace: 'studio', conversationId: fermee, project: 'inbox' });
    await fileFinie();
    verifier('« Refaire » pendant une création : à la suite', refaite.statut === 200 && suite.statut === 202 && (await prises(fermee)) === 2, `${refaite.statut} ${suite.statut} ${await prises(fermee)}`);
  }
  {
    const [ratee, bonne] = [numero(29), numero(30)];
    await enFile(ratee, 'ÉCHEC-JUGE A clay pot');
    await enFile(bonne, 'A tin pot');
    await fileFinie();
    const [ligne] = (await file()).elements ?? [];
    verifier('une création ratée reste avec sa raison, la suivante se fait', ligne?.etat === 'echec' && Boolean(ligne.erreur) && (await prises(bonne)) === 1, `${ligne?.etat} ${ligne?.erreur}`);
    await api.lire('/api/file/retirer', { id: ligne?.id });
  }
  {
    const [duStudio, duChat] = [numero(31), numero(32)];
    const { corps: tour } = await api.tour(duChat, 'Une image. ' + image('A leather chair'));
    const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    await enFile(duStudio, 'LENT-JUGE A velvet chair');
    await seCree();
    // Acceptée pendant que l'autre se crée : elle attend son tour, sa réponse vient à son départ.
    const acceptee = api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: attente.requestId, approvalToken: attente.approvalToken, permission: 'once' });
    let vue = '';
    for (let essai = 0; essai < 40 && !vue.includes('chat'); essai++, await pause(100)) vue = ((await file()).elements ?? []).map(e => `${e.origine}:${e.etat}`).join();
    await acceptee;
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 90000);
    await fileFinie();
    verifier('une création du Chat attend son tour dans la même file', vue === 'studio:encours,chat:attend', vue);
    verifier('… puis se fait, une fois chacune', fin.etat === 'fini' && (await resultat(duChat)).status === 'success' && (await prises(duStudio)) === 1 && (await prises(duChat)) === 1 && (await etats()) === '', `${fin.etat} ${await prises(duStudio)} ${await prises(duChat)}`);
  }
  {
    const [duStudio, duChat] = [numero(35), numero(36)];
    const { corps: tour } = await api.tour(duChat, 'Une image. ' + image('A paper chair'));
    const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    await enFile(duStudio, 'LENT-JUGE An iron chair');
    await seCree();
    const acceptee = api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: attente.requestId, approvalToken: attente.approvalToken, permission: 'once' });
    let vue = '';
    for (let essai = 0; essai < 40 && !vue.includes('chat'); essai++, await pause(100)) vue = ((await file()).elements ?? []).map(e => `${e.origine}:${e.etat}`).join();
    const refus = await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: attente.requestId });
    await acceptee;
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 90000);
    await fileFinie();
    verifier('une création du Chat refusée pendant qu’elle attend son tour : rien n’est créé, l’autre finit', vue.includes('chat:attend') && refus.corps?.denied === true && fin.etat === 'fini' && (await prises(duChat)) === 0 && (await prises(duStudio)) === 1 && (await etats()) === '', `${vue} ${JSON.stringify(refus.corps)} ${fin.etat} ${await prises(duChat)} ${await prises(duStudio)}`);
  }
  // Un message n'attend que la création déjà commencée : celles de la file passent après sa réponse, et celle du Chat qui
  // attendait son tour garde sa place ; son résultat vient à la place de « elle attend son tour ».
  const laissee = async (conversation, prompt, serie) => {
    const { corps: tour } = await api.tour(conversation, (serie ? 'Trois variantes. ' : 'Une image. ') + image(prompt, serie));
    const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    await enFile(numero(50), 'LENT-JUGE A stone bridge');
    await seCree();
    void api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: attente.requestId, approvalToken: attente.approvalToken, permission: 'once' }).catch(() => {});
    for (let essai = 0; essai < 40 && !(await file()).elements?.some(e => e.origine === 'chat'); essai++) await pause(100);
    const { corps: suivant } = await api.tour(conversation, 'Autre chose.');
    await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 20000);
    return suivant;
  };
  const place = async conversation => {
    const messages = (await api.lire(`/api/history/${conversation}`)).corps?.messages ?? [];
    return messages.map(m => (m.role === 'tool' ? 'tool:' + JSON.parse(m.content).status : m.tool_calls ? 'appel' : m.role)).join();
  };
  {
    const [un, deux, parle] = [numero(51), numero(52), numero(53)];
    await enFile(un, 'LENT-JUGE A copper kettle');
    await enFile(deux, 'LENT-JUGE A copper bell');
    await seCree();
    const { corps: tour } = await api.tour(parle, 'Bonjour pendant la file.');
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
    const reste = await etats(), faites = [await prises(un), await prises(deux)].join();
    verifier('un message pendant la file n’attend que la création commencée', fin.etat === 'fini' && faites === '1,0', `${fin.etat} ${faites} ${reste}`);
    verifier('… et la file reprend après sa réponse', (await fileFinie()) && (await prises(deux)) === 1);
  }
  {
    const chat = numero(54);
    const suivant = await laissee(chat, 'A glass bridge');
    const attendent = ((await file()).elements ?? []).map(e => `${e.origine}:${e.etat}`).join();
    const fin = await api.attendre(suivant.id, ['fini', 'echec', 'interrompu'], 60000);
    const pendant = await place(chat);
    const vide = await fileFinie();
    for (let essai = 0; essai < 50 && !(await place(chat)).includes('success'); essai++) await pause(100);
    verifier('un message laisse à la file la création qui attendait son tour', attendent.includes('chat:attend') && fin.etat === 'fini' && pendant === 'user,appel,tool:queued,user,assistant', `${attendent} ${fin.etat} ${pendant}`);
    verifier('… elle se fait une fois, son résultat à sa place', vide && (await prises(chat)) === 1 && (await place(chat)) === 'user,appel,tool:success,user,assistant', `${await prises(chat)} ${await place(chat)}`);
  }
  {
    const chat = numero(55);
    const suivant = await laissee(chat, 'A wooden bridge', ['A second wooden bridge', 'A third wooden bridge'].map(p => p + ', ' + DETAILS));
    const fin = await api.attendre(suivant.id, ['fini', 'echec', 'interrompu'], 60000);
    const vide = await fileFinie(120000);
    for (let essai = 0; essai < 50 && (await resultat(chat)).status !== 'success'; essai++) await pause(100);
    const dit = await resultat(chat);
    verifier('… une série aussi, toutes ses images', fin.etat === 'fini' && vide && dit.status === 'success' && dit.images?.length === 3 && (await prises(chat)) === 3, `${fin.etat} ${dit.status} ${dit.images?.length} ${await prises(chat)} ${await etats()}`);
  }
  {
    const chat = numero(56);
    await laissee(chat, 'A rope bridge');
    await tuer();
    await pret();
    const vide = await fileFinie(120000);
    for (let essai = 0; essai < 50 && !(await place(chat)).includes('success'); essai++) await pause(100);
    verifier('… le serveur tué entre-temps : elle repart seule, une fois', vide && (await prises(chat)) === 1 && (await place(chat)).startsWith('user,appel,tool:success'), `${await prises(chat)} ${await place(chat)} ${JSON.stringify((await file()).elements).slice(0, 300)}`);
  }
  {
    const chat = numero(57);
    await laissee(chat, 'A sunken bridge');
    const ligne = ((await file()).elements ?? []).find(e => e.origine === 'chat');
    await api.lire('/api/file/retirer', { id: ligne?.id });
    await fileFinie();
    for (let essai = 0; essai < 100 && !(await place(chat)).includes('denied'); essai++) await pause(100);
    verifier('… retirée de la file : rien n’est créé, la conversation le sait', Boolean(ligne) && (await prises(chat)) === 0 && (await place(chat)).startsWith('user,appel,tool:denied'), `${await prises(chat)} ${await place(chat)}`);
  }
  // Un message écrit pendant que la création de sa conversation se fait. Le modèle de cet ordinateur lui a rendu la carte : il
  // attend sa fin. Un modèle en ligne répond tout de suite, et la file la finit : une image, une série, arrêtée sur son cadre, le
  // serveur tué.
  {
    const placee = async (conversation, voulue, delai = 40000) => {
      for (const fin = Date.now() + delai; Date.now() < fin && (await place(conversation)) !== voulue; ) await pause(100);
      return place(conversation);
    };
    const etatDuTravail = async () => (await api.lire('/api/tools/job')).corps?.state;
    const puis = prompt => `{{puis:create_image:${prompt}, ${DETAILS}}} `;
    const pendant = async (conversation, prompt, serie, ensuite = '') => {
      const { corps: tour } = await api.tour(conversation, 'Une image. ' + ensuite + image(prompt, serie));
      if (serie) for (let essai = 0; essai < 300 && (await prises(conversation)) < 1; essai++) await pause(100);
      await seCree();
      const { corps: ecrit } = await api.tour(conversation, 'Et en attendant ?');
      return { tour, ecrit };
    };
    const [REPONDU, FAITE] = ['user,appel,tool:queued,user,assistant', 'user,appel,tool:success,user,assistant'];
    const SUIVIE = FAITE + ',user,appel,tool:success';
    await api.lire('/api/start', {});
    await pret();
    await seules(true);
    {
      const chat = numero(70);
      const { ecrit } = await pendant(chat, 'LENT-JUGE A paper lantern');
      await pause(1500);
      const [avant, travail] = [await place(chat), await etatDuTravail()];
      const apres = await placee(chat, FAITE);
      verifier('un message pendant la création, le modèle hors de la carte : il attend sa fin', Boolean(ecrit?.enAttente) && travail === 'generating' && !avant.includes('user,assistant') && apres === FAITE, `${travail} ${avant} → ${apres}`);
    }
    {
      const chat = numero(75);
      await pendant(chat, 'LENT-JUGE A clay pot', undefined, puis('A clay cup'));
      const apres = await placee(chat, SUIVIE, 60000);
      verifier('une image, puis une autre, un message entre les deux : la seconde suit la réponse, une fois', apres === SUIVIE && (await prises(chat)) === 2 && (await demandees('clay cup')) === 1, `${apres} ${await prises(chat)} ${await demandees('clay cup')}`);
    }
    const port = await new Promise(ok => {
      const libre = createServer().listen(0, '127.0.0.1', () => {
        const { port } = libre.address();
        libre.close(() => ok(port));
      });
    });
    const enLigne = spawn(process.execPath, [join(ici, 'faux', 'llama.mjs'), '--offline', '--host', '127.0.0.1', '--port', String(port), '--api-key', 'juge'], { stdio: 'ignore', windowsHide: true });
    const choisir = async () => {
      const { corps } = await api.lire('/api/remote/save', { preset: 'custom', name: 'Juge', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'juge', key: 'juge' });
      return (await api.lire('/api/remote/select', { id: corps?.saved?.id })).statut;
    };
    await pause(800);
    const choisi = await choisir();
    {
      const chat = numero(71);
      const { tour, ecrit } = await pendant(chat, 'LENT-JUGE A brass lantern');
      const repondu = await placee(chat, REPONDU, 6000);
      const [travail, ligne, fin] = [await etatDuTravail(), await etats(), (await api.lire(`/api/tours/${tour.id}`)).corps?.etat];
      verifier('le modèle en ligne répond pendant la création, qui continue', choisi === 200 && Boolean(ecrit?.enAttente) && repondu === REPONDU && travail === 'generating' && ligne === 'encours' && fin === 'fini', `${choisi} ${repondu} ${travail} ${ligne} ${fin}`);
      const vide = await fileFinie();
      const faite = await placee(chat, FAITE);
      verifier('… elle finit une fois, son résultat à sa place', vide && faite === FAITE && (await prises(chat)) === 1 && (await demandees('brass lantern')) === 1, `${faite} ${await prises(chat)} ${await demandees('brass lantern')}`);
    }
    {
      const chat = numero(72);
      await pendant(chat, 'A tin jug', ['LENT-JUGE A second tin jug', 'A third tin jug'].map(p => p + ', ' + DETAILS));
      const repondu = await placee(chat, 'user,appel,tool:partial,user,assistant', 6000);
      const [dit, travail] = [await resultat(chat), await etatDuTravail()];
      const vide = await fileFinie(120000);
      const faite = await placee(chat, FAITE);
      const fini = await resultat(chat);
      verifier('… à la deuxième image d’une série aussi', repondu.endsWith('tool:partial,user,assistant') && dit.made === 1 && /^Série en cours/.test(dit.message) && travail === 'generating', `${repondu} ${dit.made} ${travail}`);
      verifier('… et les trois viennent, une fois chacune', vide && faite === FAITE && fini.made === 3 && (await prises(chat)) === 3 && (await demandees('tin jug')) === 3, `${faite} ${fini.made} ${await prises(chat)} ${await demandees('tin jug')}`);
    }
    {
      const chat = numero(73);
      await pendant(chat, 'LENT-JUGE A torn kite');
      await placee(chat, REPONDU, 6000);
      await api.lire('/api/tools/cancel', { jobId: (await api.lire('/api/tools/job')).corps?.id });
      const arretee = await placee(chat, REPONDU.replace('queued', 'cancelled'));
      const garde = (await api.lire(`/api/history/${chat}`)).corps?.messages?.[2];
      verifier('… arrêtée ensuite sur son cadre : elle le dit et se reprend', arretee === REPONDU.replace('queued', 'cancelled') && Boolean(garde?.reprise) && (await prises(chat)) === 0 && (await etats()) === '', `${arretee} ${JSON.stringify(garde?.reprise)} « ${await etats()} »`);
    }
    {
      const chat = numero(74);
      await pendant(chat, 'LENT-JUGE A wet umbrella');
      const repondu = await placee(chat, REPONDU, 6000);
      await tuer();
      const vide = await fileFinie(120000);
      const faite = await placee(chat, FAITE);
      verifier('… le serveur tué juste après : elle se refait seule, une prise', repondu === REPONDU && vide && faite === FAITE && (await prises(chat)) === 1, `${repondu} ${vide} ${faite} ${await prises(chat)}`);
    }
    // Laissée à la file, son résultat la fait suivre ; le serveur tué entre-temps aussi.
    for (const [chat, objet, tue] of [[numero(76), 'copper pan', false], [numero(77), 'copper lid', true]]) {
      await api.lire('/api/start', {});
      await pret();
      // Accepté même pendant que la suite d'avant (la 74) se cherche, que rien ne montre : refusé, ces messages partiraient
      // sans clé. (Une réponse qui se montre encore, elle, le refuse : sa fin d'abord.)
      for (let essai = 0; essai < 100 && (await api.lire('/api/tours')).corps?.tours?.length; essai++) await pause(200);
      const choisi = await choisir();
      await pendant(chat, `LENT-JUGE A ${objet}`, undefined, puis(`A polished ${objet}`));
      const repondu = await placee(chat, REPONDU, 6000);
      // Le coffre de l'essai est en mémoire : relancé, le serveur n'a plus la clé du modèle en ligne.
      if (tue) {
        await tuer();
        await choisir();
      }
      const apres = await placee(chat, SUIVIE, 120000);
      verifier(tue ? '… le serveur tué avant la fin de la première aussi' : '… laissée à la file, ce qui devait la suivre part quand elle finit', choisi === 200 && repondu === REPONDU && apres === SUIVIE && (await prises(chat)) === 2 && (await demandees('polished ' + objet)) === 1, `${choisi} ${repondu} ${apres} ${await prises(chat)} ${await demandees('polished ' + objet)}`);
    }
    // La vraie page ouverte : la réponse vient sous la création, dont le même cadre continue sans repartir ; ce qui devait la
    // suivre vient ensuite, sous un bloc à lui.
    if (navigateurPresent()) {
      await api.lire('/api/start', {});
      await pret();
      await choisir();
      const page = await navigateur(join(racine, 'profil-pendant'));
      const vu = () =>
        page.evaluer(`JSON.stringify((() => {
          const fil = document.querySelector('#messages'), cadres = [...fil.querySelectorAll('.creation-cadre, [data-etat]')].filter(e => ['vide', 'encours', 'faite', 'echec'].includes(e.dataset.etat));
          const dit = fil.textContent, cadre = cadres[0], question = [...fil.querySelectorAll('*')].find(e => !e.children.length && e.textContent.includes('Et en attendant ?'));
          return { etats: cadres.map(e => e.dataset.etat), repondu: dit.includes('Et en attendant ?') && dit.split('faux modèle du juge').length > 1, reponses: dit.split('faux modèle du juge').length - 1, meme: Boolean(cadre) && cadre === window.sonCadre && cadre.querySelector('.metal') === window.sonMetal, suite: Boolean(cadres[1] && question && question.compareDocumentPosition(cadres[1]) & 4), dessous: Boolean(cadre && question && cadre.compareDocumentPosition(question) & 4), croix: Boolean(cadre?.querySelector('button')) };
        })())`).then(JSON.parse);
      const attendre = async (juste, delai) => {
        let dernier = null;
        for (const fin = Date.now() + delai; Date.now() < fin; await pause(150)) if (juste((dernier = await vu()))) break;
        return dernier;
      };
      const ecrire = async mots => {
        await page.evaluer(`(() => { const p = document.querySelector('#prompt'); p.value = ${JSON.stringify(mots)}; p.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await pause(400);
        await page.evaluer(`document.querySelector('#chat-form').requestSubmit(); true`);
      };
      try {
        await page.envoyer('Page.navigate', { url: serveur.url });
        for (let essai = 0; essai < 100 && !(await page.evaluer(`Boolean(document.querySelector('#prompt') && document.readyState === 'complete')`)); essai++) await pause(200);
        await pause(1500);
        await ecrire('Une image. ' + puis('LENT-JUGE A felt hat') + image('LENT-JUGE A straw hat'));
        await seCree();
        await page.evaluer(`window.sonMetal = (window.sonCadre = document.querySelector('#messages figure.creation')).querySelector('.metal'); true`);
        await ecrire('Et en attendant ?');
        // (Sa croix vient quand la file la tient : la réponse peut s'écrire juste avant.)
        const pendantElle = await attendre(v => v.repondu && v.dessous && v.croix, 6000);
        const travail = await etatDuTravail();
        verifier('la page ouverte : la réponse vient sous la création, son cadre continue et garde sa croix', travail === 'generating' && pendantElle.repondu && pendantElle.dessous && pendantElle.etats.join() === 'encours' && pendantElle.meme && pendantElle.croix, `${travail} ${JSON.stringify(pendantElle)}`);
        await fileFinie();
        const apres = await attendre(v => v.etats[0] === 'faite', 15000);
        verifier('… puis montre sa prise, une fois, à sa place', apres.etats[0] === 'faite' && apres.dessous, JSON.stringify(apres));
        const commencee = v => /^faite,(encours|faite)$/.test(v.etats.join());
        const suivie = await attendre(commencee, 15000);
        verifier('… ce qui devait la suivre commence seul, sous la réponse', commencee(suivie) && suivie.suite && suivie.reponses === 1, JSON.stringify(suivie));
        await fileFinie();
        const deux = await attendre(v => v.etats.join() === 'faite,faite', 20000);
        verifier('… et finit de même, la réponse dite une seule fois', deux.etats.join() === 'faite,faite' && deux.reponses === 1, JSON.stringify(deux));
      } finally {
        await page.fermer();
      }
    }
    await api.lire('/api/remote/select', { id: null });
    enLigne.kill();
    await seules(false);
    await api.lire('/api/start', {});
    await pret();
  }
  // Une proposition déjà montrée, ses réglages changés, mise dans la file telle quelle ; le serveur tué, elle est refaite.
  {
    const [devant, montree] = [numero(33), numero(34)];
    const { corps: proposee } = await api.lire('/api/tools/action', { name: 'create_image', arguments: { prompt: 'A marble fountain, ' + DETAILS }, conversationId: montree, project: 'inbox', studio: true });
    const autre = proposee?.choix?.find(ligne => ligne.cle === 'format')?.liste.find(choix => choix.change && !choix.choisi);
    const { corps: revue } = await api.lire('/api/tools/revise', { requestId: proposee?.requestId, approvalToken: proposee?.approvalToken, edits: autre?.change });
    const voulue = [revue?.cadre?.largeur, revue?.cadre?.hauteur].join('x');
    await enFile(devant, 'LENT-JUGE A dry fountain');
    const demande = { requestId: revue?.requestId, approvalToken: revue?.approvalToken, trace: 'studio', conversationId: montree, project: 'inbox' };
    const ajoutee = await api.lire('/api/file', demande);
    const encore = await api.lire('/api/file', demande);
    verifier('une proposition montrée va dans la file, une seule fois, avec son appel', ajoutee.statut === 202 && ajoutee.corps?.element?.callId === revue?.call?.id && Boolean(revue?.call?.id) && encore.statut >= 400, `${ajoutee.statut} ${ajoutee.corps?.element?.callId} ${encore.statut}`);
    await seCree();
    await tuer();
    const vide = await fileFinie();
    const prise = ((await api.lire(`/api/gallery/${montree}`)).corps?.runs ?? [])[0];
    const faite = [prise?.parameters?.width, prise?.parameters?.height].join('x');
    verifier('… le serveur tué avant son tour : elle se fait une fois, aux réglages choisis', vide && (await prises(montree)) === 1 && (await prises(devant)) === 1 && faite === voulue, `${await prises(montree)} ${faite} ${voulue} « ${await etats()} »`);
    const { corps: refaite } = await api.lire('/api/tools/remake', { conversationId: montree, id: prise?.id, project: 'inbox' });
    const remise = await api.lire('/api/file', { requestId: refaite?.requestId, approvalToken: refaite?.approvalToken, trace: 'studio', conversationId: montree, project: 'inbox' });
    const finie = await fileFinie();
    verifier('… « Refaire » aussi', remise.statut === 202 && finie && (await prises(montree)) === 2, `${remise.statut} ${await prises(montree)}`);
  }
  // Une création lancée à la main prend sa place dès qu'elle est demandée : un message écrit pendant qu'elle attend vient après
  // elle, le serveur tué entre-temps. Retirée, il n'en reste rien ; arrêtée, elle le dit et se reprend.
  {
    const [devant, ici, seule] = [numero(60), numero(61), numero(62)];
    const demander = async (conversation, prompt) => {
      const { corps } = await api.lire('/api/tools/action', { name: 'create_image', arguments: { prompt: prompt + ', ' + DETAILS }, conversationId: conversation, project: 'inbox', studio: true });
      return api.lire('/api/file', { requestId: corps?.requestId, approvalToken: corps?.approvalToken, trace: 'studio', conversationId: conversation, project: 'inbox' });
    };
    const placee = async (conversation, voulue) => {
      for (let essai = 0; essai < 80 && (await place(conversation)) !== voulue; essai++) await pause(100);
      return place(conversation);
    };
    await enFile(devant, 'LENT-JUGE A slow river');
    await seCree();
    await demander(ici, 'A tin robot');
    await demander(seule, 'A tin whistle');
    const attend = await placee(ici, 'user,appel,tool:queued');
    const { corps: tour } = await api.tour(ici, 'Merci !');
    await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
    const apres = await place(ici);
    verifier('une création à la main prend sa place dès qu’elle est demandée, le message d’après vient après', attend === 'user,appel,tool:queued' && apres === 'user,appel,tool:queued,user,assistant', `${attend} → ${apres}`);
    await placee(seule, 'user,appel,tool:queued');
    const ligne = ((await file()).elements ?? []).find(e => e.conversationId === seule);
    await api.lire('/api/file/retirer', { id: ligne?.id });
    let partie = 200;
    for (let essai = 0; essai < 50 && partie !== 404; essai++, await pause(100)) partie = (await api.lire(`/api/history/${seule}`)).statut;
    verifier('… retirée avant de se faire : rien n’en reste', Boolean(ligne) && partie === 404, String(partie));
    await tuer();
    const vide = await fileFinie();
    const finie = await placee(ici, 'user,appel,tool:success,user,assistant');
    verifier('… le serveur tué entre-temps, son résultat vient à sa place, une fois', vide && finie === 'user,appel,tool:success,user,assistant' && (await prises(ici)) === 1, `${finie} ${await prises(ici)}`);

    await api.lire('/api/start', {});
    await pret();
    await demander(seule, 'LENT-JUGE A tin drum');
    await seCree();
    await pause(1500);
    await api.lire('/api/tools/cancel', { jobId: (await api.lire('/api/tools/job')).corps?.id });
    const arretee = await placee(seule, 'user,appel,tool:cancelled');
    const garde = (await api.lire(`/api/history/${seule}`)).corps?.messages?.[2];
    const { corps: revenue } = await api.lire('/api/tools/again', { conversationId: seule, callId: garde?.tool_call_id, remplace: true });
    const lancee = await api.lire('/api/file', { requestId: revenue?.requestId, approvalToken: revenue?.approvalToken, conversationId: seule, project: 'inbox' });
    await fileFinie();
    const reprise = await placee(seule, 'user,appel,tool:success');
    verifier('… arrêtée en route, elle dit où elle en était et se reprend à sa place', arretee === 'user,appel,tool:cancelled' && garde.part > 0 && Boolean(garde.reprise) && lancee.statut === 202 && reprise === 'user,appel,tool:success' && (await prises(seule)) === 1, `${arretee} ${garde?.part} ${revenue?.error ?? ''} ${lancee.statut} ${reprise} ${await prises(seule)}`);
  }
  // Une création du Chat refusée, puis une série arrêtée en route : reprises avec leurs réglages, sans le modèle, le serveur
  // tué entre-temps ; leur résultat prend la place de l'ancien.
  {
    const conversation = numero(37);
    const dernier = async conversation => [...((await api.lire(`/api/history/${conversation}`)).corps?.messages ?? [])].reverse().find(m => m.role === 'tool');
    const recu = await recus(dossiers);
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('A stone well'));
    const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
    const autre = attente?.choix?.find(ligne => ligne.cle === 'format')?.liste.find(choix => choix.change && !choix.choisi);
    const { corps: revue } = await api.lire('/api/tools/revise', { requestId: attente?.requestId, approvalToken: attente?.approvalToken, edits: autre?.change });
    const taille = p => [p?.cadre?.largeur, p?.cadre?.hauteur].join('x');
    await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: revue?.requestId });
    await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
    const gardee = await dernier(conversation);
    await tuer();
    await api.lire('/api/start', {});
    await pret();
    const reprendre = async (conversation, callId, plus = {}) => (await api.lire('/api/tools/again', { conversationId: conversation, callId, remplace: true, edit: true, ...plus })).corps;
    const revenue = await reprendre(conversation, gardee?.tool_call_id);
    verifier('une création refusée revient avec ses réglages, le serveur tué entre-temps', Boolean(gardee?.reprise) && revenue?.call?.id === gardee.tool_call_id && taille(revenue) === taille(revue) && !revenue.reproposed && revenue.autoAllow === false, `${taille(revenue)} ${taille(revue)} ${JSON.stringify(gardee?.reprise)} ${revenue?.error ?? ''}`);
    // Quittée encore, un réglage changé : il reste.
    const { corps: plus } = await api.lire('/api/tools/revise', { requestId: revenue?.requestId, approvalToken: revenue?.approvalToken, edits: { seed: 4242 } });
    await api.lire('/api/tools/cancel', { requestId: plus?.requestId });
    const encore = await reprendre(conversation, gardee?.tool_call_id);
    verifier('… quittée de nouveau, ce que l’utilisateur y a changé reste', taille(encore) === taille(revue) && encore?.plan?.parameters?.seed === 4242, `${taille(encore)} ${encore?.plan?.parameters?.seed}`);
    const lancee = await api.lire('/api/file', { requestId: encore?.requestId, approvalToken: encore?.approvalToken, conversationId: conversation, project: 'inbox' });
    const deux = await api.lire('/api/tools/again', { conversationId: conversation, callId: gardee?.tool_call_id, remplace: true });
    await fileFinie();
    for (let essai = 0; essai < 50 && (await resultat(conversation)).status !== 'success'; essai++) await pause(100);
    const { corps: lue } = await api.lire(`/api/history/${conversation}`);
    const faite = await dernier(conversation);
    verifier('… lancée sans le modèle, une fois : son résultat prend la place du refus', lancee.statut === 202 && deux.statut === 409 && (await prises(conversation)) === 1 && lue.messages.filter(m => m.role === 'tool').length === 1 && JSON.parse(faite.content).status === 'success' && !faite.reprise, `${lancee.statut} ${lancee.corps?.error ?? ''} ${deux.statut} ${await prises(conversation)} ${faite?.content?.slice(0, 120)}`);
    verifier('… le modèle de chat n’a rien reçu de plus', (await recus(dossiers)) - recu <= 2, String((await recus(dossiers)) - recu));

    const serie = numero(39);
    const { corps: trois } = await api.tour(serie, 'Trois images. ' + image('A copper bell', ['LENT-JUGE A silver bell, ' + DETAILS, 'A golden bell, ' + DETAILS]));
    const { attente: premiere } = await api.attendre(trois.id, ['attente', 'fini', 'echec']);
    await api.lire(`/api/tours/${trois.id}/reponse`, { decision: 'execute', requestId: premiere?.requestId, permission: 'once' });
    for (let essai = 0; essai < 300 && (await prises(serie)) < 1; essai++) await pause(200);
    await seCree();
    await pause(2500);
    await api.lire(`/api/tours/${trois.id}/arreter`, {});
    await api.attendre(trois.id, ['fini', 'echec', 'interrompu'], 60000);
    const coupee = await dernier(serie);
    const suite = await reprendre(serie, coupee?.tool_call_id);
    verifier('une série arrêtée en route dit où elle en était, et reprend celles qui manquent', coupee?.reprise?.faites === 1 && coupee.reprise.total === 3 && coupee.part > 0 && coupee.part < 1 && suite?.series?.total === 2, `${JSON.stringify(coupee?.reprise)} ${coupee?.part} ${JSON.stringify(suite?.series)} ${suite?.error ?? ''}`);
    await api.lire('/api/file', { requestId: suite?.requestId, approvalToken: suite?.approvalToken, conversationId: serie, project: 'inbox' });
    await fileFinie();
    for (let essai = 0; essai < 50 && (await resultat(serie)).made !== 3; essai++) await pause(100);
    const dit = await resultat(serie);
    verifier('… les trois sont là, aucune refaite', dit.made === 3 && dit.asked === 3 && (await prises(serie)) === 3 && !(await dernier(serie)).reprise, `${dit.made}/${dit.asked} ${await prises(serie)}`);
  }
  // 38-43. Un film écrit par le serveur (`film: true`) : ses plans se posent un à un dans une bobine ; coupé, mal écrit,
  // le serveur tué : ceux déjà écrits restent, et c'est dit ; ses créations partent dans la file en une seule demande.
  {
    const filmer = (conversation, plans, mot, fin) =>
      api.lire('/api/tours', { conversationId: conversation, project: 'inbox', film: true, message: { role: 'user', content: `Un film. {{appel:make_film:${JSON.stringify({ request: `Un film de trente secondes FILM-JUGE:${plans}:${mot}:${fin} dans une rue.` })}}}` } });
    const FINS = ['fini', 'echec', 'interrompu'];
    const bobine = async conversation => {
      // Ses créations ajoutent leurs lignes après lui.
      const { corps } = await api.lire(`/api/history/${conversation}`);
      const garde = (corps?.messages ?? []).find(m => m.role === 'tool' && m.content.includes('film_sent'));
      const { bobine: ou } = JSON.parse(garde?.content ?? '{}');
      return ou ? (await api.lire(`/api/montages/${ou.id}`)).corps : null;
    };
    const plans = lue => (lue?.plans ?? lue?.bobine?.plans ?? []);
    const nombreDeBobines = async () => {
      const { corps } = await api.lire('/api/montages');
      return (Array.isArray(corps) ? corps : (corps?.montages ?? corps?.bobines ?? [])).length;
    };
    const entier = numero(40);
    const { corps: tour } = await filmer(entier, 4, 'TOUT', 'entier');
    let vus = 0;
    for (let essai = 0; essai < 200 && !vus; essai++, await pause(50)) vus = plans(await bobine(entier)).length;
    const encore = (await api.lire(`/api/tours/${tour.id}`)).corps?.etat;
    const fin = await api.attendre(tour.id, FINS, 60000);
    const dit = await resultat(entier);
    verifier('un film : ses plans arrivent dans la bobine pendant qu’il s’écrit', vus > 0 && vus < 4 && !FINS.includes(encore), `${vus} plans, tour ${encore}`);
    verifier('… écrit en entier, la conversation dit où il est', fin.etat === 'fini' && dit.status === 'film_sent' && !dit.erreur && plans(await bobine(entier)).length === 4, `${fin.etat} ${fin.fin?.erreur ?? ''} ${JSON.stringify(dit).slice(0, 160)}`);
    await pause(1500);
    verifier('… « Demander » : aucune création n’est partie', (await etats()) === '' && (await demandees('TOUT')) === 0, await etats());
    const ou = dit.bobine ?? {};
    const parti = await api.lire('/api/file/film', { projet: ou.project, id: ou.id, conversationId: entier });
    const enTout = (parti.corps?.elements ?? []).length;
    await seCree();
    await tuer();
    const deux = await api.lire('/api/file/film', { projet: ou.project, id: ou.id, conversationId: entier });
    const doublons = (deux.corps?.elements ?? []).length;
    const vide = await fileFinie(180000);
    const faits = plans(await bobine(entier));
    verifier('… un seul accord met tout le film en file', parti.statut === 200 && enTout === 4, `${parti.statut} ${enTout} ${JSON.stringify(parti.corps).slice(0, 120)}`);
    verifier('… le serveur tué au milieu, redemandé : rien en double', doublons <= 4 && vide && (await prises(entier)) === 4, `${doublons} ${await prises(entier)} ${await etats()}`);
    verifier('… chaque prise à sa place dans la bobine', faits.length === 4 && faits.every(plan => plan.source && !plan.todo), JSON.stringify(faits.map(plan => Boolean(plan.source))));

    for (const [n, fin, quoi] of [[41, 'coupe', 'coupé au milieu d’un plan'], [42, 'casse', 'dont un plan est mal écrit']]) {
      const conversation = numero(n);
      const { corps: tour } = await filmer(conversation, 2, fin.toUpperCase(), fin);
      const vue = await api.attendre(tour.id, FINS, 60000);
      const dit = await resultat(conversation);
      const poses = plans(await bobine(conversation));
      verifier(`un film ${quoi} : les deux plans écrits restent, l’erreur est dite`, vue.etat === 'echec' && /arrêté en chemin/.test(JSON.stringify(vue.fin ?? '')) && poses.length === 2 && Boolean(dit.erreur), `${vue.etat} ${poses.length} ${JSON.stringify(vue.fin)?.slice(0, 160)}`);
    }
    {
      const avant = await nombreDeBobines();
      const { corps: tour } = await filmer(numero(43), 1, 'VIDE', 'vide');
      const vue = await api.attendre(tour.id, FINS, 60000);
      verifier('un film sans aucun plan : pas de bobine vide, l’erreur est dite', vue.etat === 'echec' && (await nombreDeBobines()) === avant && (await resultat(numero(43))).status === 'error', `${vue.etat} ${avant} → ${await nombreDeBobines()}`);
    }
    {
      const conversation = numero(44);
      const { corps: tour } = await filmer(conversation, 20, 'TUER', 'entier');
      for (let essai = 0; essai < 200 && plans(await bobine(conversation)).length < 2; essai++) await pause(100);
      await tuer();
      await pause(2000);
      const vue = (await api.lire(`/api/tours/${tour.id}`)).corps;
      const poses = plans(await bobine(conversation)).length;
      verifier('serveur tué pendant qu’un film s’écrit : ses plans restent, la conversation le dit', vue?.etat === 'interrompu' && poses >= 2 && poses < 20 && Boolean((await resultat(conversation)).erreur), `${vue?.etat} ${poses}`);
    }
    // Le film vu du Chat : un plan raté faute de mémoire propose une taille plus petite, qui le fait ; tenue ensuite.
    {
      await api.lire('/api/start', {});
      await pret();
      const [conversation, id] = [numero(46), numero(946)];
      const montage = {
        schemaVersion: 1, id, name: 'Mémoire', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
        plans: [{ id: numero(947), kind: 'video', from: 0, to: 2, todo: { prompt: 'Une rue sous la pluie, MÉMOIRE-JUGE, ' + DETAILS } }],
      };
      await api.lire('/api/montages/save', { montage });
      const vue = async () => (await api.lire(`/api/film?projet=inbox&id=${id}`)).corps;
      await api.lire('/api/file/film', { projet: 'inbox', id, conversationId: conversation });
      await fileFinie();
      const ratee = await vue();
      const [plan] = ratee?.plans ?? [];
      verifier('le film vu du Chat : un plan raté faute de mémoire propose une taille plus petite', plan?.etat === 'echec' && Boolean(plan.erreur) && Boolean(plan.refaire?.change), JSON.stringify(plan)?.slice(0, 300));
      const { corps: changee } = await api.lire('/api/film', { projet: 'inbox', id, revision: ratee?.revision, change: plan?.refaire?.change ?? {} });
      const taille = changee?.choix?.find(ligne => ligne.cle === 'taille')?.mot;
      await api.lire('/api/file/relancer', { id: plan?.file });
      await fileFinie();
      const [fait] = (await vue())?.plans ?? [];
      verifier('… choisie puis relancée, le plan se fait', taille === plan?.refaire?.mot && fait?.etat === 'fait' && Boolean(fait.prise?.adresse) && !fait.refaire, `${taille} ${JSON.stringify(fait)?.slice(0, 300)}`);
    }
    {
      await api.lire('/api/start', {});
      await pret();
      await seules(true);
      const conversation = numero(45);
      const { corps: tour } = await filmer(conversation, 2, 'SEUL', 'entier');
      const vue = await api.attendre(tour.id, FINS, 60000);
      const vide = await fileFinie(120000);
      verifier('« Tout autoriser » : le film complet se crée sans un clic', vue.etat === 'fini' && vide && (await prises(conversation)) === 2 && plans(await bobine(conversation)).filter(plan => plan.source).length === 2, `${vue.etat} ${await prises(conversation)} ${await etats()}`);
      await seules(false);
    }
  }
  // 16-19. Une vidéo cloud demandée au chat (Runware, le faux service ; le modèle choisi pour les vidéos) : son prix et
  // l'accord à chaque fois, envoyée une seule fois, une ligne au registre ; refusée, sans accord, partie seule, arrêtée.
  {
    await api.lire('/api/cloud/key', { account: 'runware', key: 'rw-test' });
    await api.lire('/api/cloud/creations', { account: 'runware', on: true, accord: { adult: true, understood: true, cap: 10 } });
    await api.lire('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
    await api.lire('/api/capabilities/default', { usage: 'video', model: 'cloud:seedance-2-0-mini' });
    const video = quoi =>
      `Une vidéo. {{appel:create_video:${JSON.stringify({ prompt: `${quoi} runs through deep snow in a pine forest at dawn, snow falls gently, slow tracking shot, ${DETAILS}, the camera moves slowly and smoothly, ambient sound of wind, steady pace, no cuts`, duration: 5 })}}}`;
    const envoyees = () => cloud.recues().filter(r => r.methode === 'POST' && JSON.stringify(r.corps ?? '').includes('videoInference')).length;
    const registre = async () => ((await api.lire('/api/cloud/spending')).corps?.entries ?? []).map(ligne => ligne.state);
    const accord = (attente, avec = true) => ({
      decision: 'execute',
      requestId: attente.requestId,
      approvalToken: attente.approvalToken,
      permission: 'once',
      ...(avec ? { cloudAgreement: attente.cloud?.agreement } : {}),
    });
    {
      const conversation = numero(1);
      const { corps: tour } = await api.tour(conversation, video('A red fox'));
      const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
      verifier('une vidéo cloud demandée au chat : proposée avec son prix, elle attend l’accord', attente?.cloud?.priceLabel && attente.autoAllow === false, attente?.cloud?.priceLabel);
      const parti = await api.lire(`/api/tours/${tour.id}/reponse`, accord(attente));
      const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 120000);
      const dit = await resultat(conversation);
      verifier('… acceptée à ce prix : envoyée une fois, la prise rangée, une ligne au registre', parti.statut === 202 && fin.etat === 'fini' && dit.status === 'success' && envoyees() === 1 && (await registre()).join() === 'done', `${fin.etat} ${dit.status} ${envoyees()} ${await registre()}`);
    }
    {
      const { corps: tour } = await api.tour(numero(2), video('A grey wolf'));
      const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
      await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: attente.requestId });
      const refusee = await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
      const { corps: autre } = await api.tour(numero(3), video('A white hare'));
      const deuxieme = (await api.attendre(autre.id, ['attente', 'fini', 'echec'])).attente;
      const sans = await api.lire(`/api/tours/${autre.id}/reponse`, accord(deuxieme, false));
      const sansFin = await api.attendre(autre.id, ['fini', 'echec', 'interrompu']);
      verifier('… refusée, ou « Générer » sans l’accord de son prix : rien n’est envoyé', refusee.etat === 'fini' && sans.statut === 403 && sansFin.etat === 'echec' && envoyees() === 1 && (await registre()).length === 1, `${sans.statut} ${sansFin.etat} ${envoyees()}`);
    }
    {
      await seules(true);
      const { corps: tour } = await api.tour(numero(4), video('A brown bear'));
      await api.attendre(tour.id, ['attente', 'fini', 'echec']);
      await pause(6000);
      const encore = (await api.lire(`/api/tours/${tour.id}`)).corps;
      verifier('… « Tout autoriser », la page fermée : elle ne part jamais sans son accord', encore.etat === 'attente' && envoyees() === 1, `${encore.etat} ${envoyees()}`);
      await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'deny', requestId: encore.attente.requestId });
      await api.attendre(tour.id, ['fini', 'echec', 'interrompu']);
      await seules(false);
    }
    {
      const conversation = numero(5);
      const { corps: tour } = await api.tour(conversation, video('A black horse'));
      const { attente } = await api.attendre(tour.id, ['attente', 'fini', 'echec']);
      await api.lire(`/api/tours/${tour.id}/reponse`, accord(attente));
      for (let essai = 0; essai < 100 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
      await pause(1500);
      await api.lire(`/api/tours/${tour.id}/arreter`, {});
      const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 60000);
      const dit = await resultat(conversation);
      // Partie, elle continue chez le service et sera payée : sa ligne reste comptée (« unknown », son estimation).
      verifier('… arrêtée pendant qu’elle se fait : le tour s’arrête, envoyée une fois, sa ligne gardée', fin.etat === 'interrompu' && dit.status === 'cancelled' && envoyees() === 2 && (await registre()).sort().join() === 'done,unknown', `${fin.etat} ${dit.status} ${envoyees()} ${await registre()}`);
    }
    await api.lire('/api/capabilities/default', { usage: 'video', model: null });
  }
  // 23-26. Un personnage mis dans une vidéo sans son image, la page fermée : son image faite seule, la vérification
  // attend dans le tour ; le serveur tué pendant qu'elle attend, elle attend encore ; « Autre image » en fait une
  // seconde, « OK » propose le remplacement (qui n'attend que « Générer »), fait avec l'image gardée ; un message envoyé
  // pendant la vérification l'annule.
  {
    await api.lire('/api/start', {});
    await pret();
    await seules(false);
    const conversation = numero(8);
    // La vidéo où mettre le personnage : la prise 1 de la conversation, faite comme le Studio la fait.
    const video = (
      await api.lire('/api/tools/action', {
        name: 'create_video',
        conversationId: conversation,
        studio: true,
        project: 'inbox',
        arguments: { prompt: 'A man walks along a beach at dawn, waves behind him, ' + DETAILS, seed: 5 },
      })
    ).corps;
    await api.lire('/api/tools/execute', { requestId: video?.requestId, approvalToken: video?.approvalToken, permission: 'once', studio: true });
    await finDeCreation();
    // Son numéro dans le projet (les cas d'avant y ont fait leurs prises).
    const clip = (await api.lire(`/api/gallery/${conversation}`)).corps?.runs?.[0]?.outputs?.[0]?.take;
    const personnage = `Mets un robot à la place de l’homme dans la prise ${clip}. {{appel:replace_character:${JSON.stringify({
      source: { take: clip },
      character: 'An old rusty robot with round glowing eyes, long thin metal arms and a dented chest plate',
      prompt: 'The man walking along the beach is replaced by the character, same walk, same camera, same light, ' + DETAILS + ', the camera moves slowly and smoothly, steady pace, no cuts',
    })}}}`;
    const verification = async id => {
      for (let essai = 0; essai < 300; essai++) {
        const vue = (await api.lire(`/api/tours/${id}`)).corps;
        if (vue?.attente?.verifier?.id || ['fini', 'echec', 'interrompu'].includes(vue?.etat)) return vue;
        await pause(200);
      }
      return null;
    };
    const { corps: tour } = await api.tour(conversation, personnage);
    const premiere = await verification(tour.id);
    if (!premiere?.attente?.verifier) {
      // Le remplacement d'un personnage manque d'un fichier dans ces modèles (sa carte de téléchargement) : passé.
      console.log(`le remplacement d’un personnage n’est pas prêt avec ces modèles (${premiere?.etat}) : les cas 23-26 sont passés.`);
    } else {
      verifier('un personnage sans image, la page fermée : son image se fait seule, la vérification attend', premiere.etat === 'attente' && (await prises(conversation)) === 2, `${premiere.etat} ${await prises(conversation)}`);
      await serveur.tuer();
      serveur = await relancer(dossiers);
      api = client(serveur);
      await api.lire('/api/start', {});
      await pret();
      const reprise = await verification(tour.id);
      verifier('… le serveur tué pendant la vérification : elle attend encore, la même image', reprise?.etat === 'attente' && reprise.attente.verifier.id === premiere.attente.verifier.id, reprise?.etat);
      await api.lire(`/api/tours/${tour.id}/reponse`, { personnage: { decision: 'again', prompt: 'A small rusty robot, full figure, plain grey background' } });
      let seconde = null;
      for (let essai = 0; essai < 300 && !(seconde?.attente?.verifier && seconde.attente.verifier.id !== premiere.attente.verifier.id); essai++) {
        seconde = (await api.lire(`/api/tours/${tour.id}`)).corps;
        await pause(200);
      }
      verifier('… « Autre image » : une seconde image, d’après le prompt donné, à vérifier', seconde?.attente?.verifier?.prompt === 'A small rusty robot, full figure, plain grey background', seconde?.attente?.verifier?.prompt);
      await api.lire(`/api/tours/${tour.id}/reponse`, { personnage: { decision: 'ok', prompt: '' } });
      let remplacement = null;
      for (let essai = 0; essai < 300 && !remplacement?.attente?.requestId; essai++) {
        remplacement = (await api.lire(`/api/tours/${tour.id}`)).corps;
        await pause(200);
      }
      await pause(4000);
      const encore = (await api.lire(`/api/tours/${tour.id}`)).corps;
      verifier('… « OK » : le remplacement proposé avec l’image gardée, il attend « Générer »', encore?.etat === 'attente' && !encore.attente?.scene && (encore.attente?.notes ?? []).some(note => note.startsWith('Prompt ')) && JSON.stringify(encore.attente.call ?? {}).includes(seconde.attente.verifier.id), `${encore?.etat} ${encore?.fin?.erreur ?? ''}`);
      if (encore?.attente) await api.lire(`/api/tours/${tour.id}/reponse`, { decision: 'execute', requestId: encore.attente.requestId, approvalToken: encore.attente.approvalToken, permission: 'once', studio: true });
      const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 120000);
      const dit = await resultat(conversation);
      verifier('… fait : le tour finit, le résultat dit l’image du personnage', fin.etat === 'fini' && dit.status === 'success' && dit.character_image?.output === seconde.attente.verifier.id, `${fin.etat} ${dit.status} ${JSON.stringify(dit.character_image)}`);
      // Un message pendant la vérification : le remplacement est annulé, le message part.
      const { corps: autre } = await api.tour(conversation, personnage);
      const attend = await verification(autre.id);
      const message = await api.tour(conversation, 'Finalement, non.');
      const annule = await api.attendre(autre.id, ['fini', 'echec', 'interrompu']);
      const lue = (await api.lire(`/api/history/${conversation}`)).corps;
      const annulation = (lue?.messages ?? []).find(m => m.role === 'tool' && m.content.includes('a annulé le remplacement'));
      verifier('un message pendant la vérification l’annule, et part', attend?.etat === 'attente' && message.statut === 202 && annule.etat === 'fini' && Boolean(annulation), `${attend?.etat} ${message.statut} ${annule.etat}`);
      await api.attendre(message.corps.id, ['fini', 'echec', 'interrompu']);
    }
  }
  // 22. Une image de cet ordinateur après une création cloud : suivie jusqu'à sa fin. La création cloud finie passait
  // devant elle dès qu'elle était faite (`/api/tools/job`), et le tour la disait « remplacée par une autre tâche ».
  {
    await seules(true);
    const conversation = numero(7);
    const { corps: tour } = await api.tour(conversation, 'Une image. ' + image('A paper boat on a pond'));
    const fin = await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 90000);
    const dit = await resultat(conversation);
    const job = (await api.lire('/api/tools/job')).corps;
    verifier('une image après une création cloud : suivie jusqu’à sa fin, la dernière création dite', fin.etat === 'fini' && dit.status === 'success' && job?.cloud === undefined && job?.conversationId === conversation, `${fin.etat} ${fin.fin?.erreur ?? ''} ${dit.status}`);
    await seules(false);
  }
  // 20-21. Ce que le modèle regarde, dessiné par le serveur (la page fermée) : deux prises lues ensemble, une seule
  // image (`contactSheet`). En « Tout autoriser », une vidéo part sans rien demander, et n'est pas regardée ensuite.
  {
    // Les images du dernier message interne que le faux modèle a reçu avec `marque`.
    const vues = async marque => {
      const noms = (await readdir(join(dossiers.journal, 'llama'))).sort().reverse();
      for (const nom of noms) {
        const { adresse, corps } = JSON.parse(await readFile(join(dossiers.journal, 'llama', nom), 'utf8'));
        if (!adresse.endsWith('/completions')) continue;
        const message = JSON.parse(corps).messages?.findLast(m => Array.isArray(m.content) && m.content.some(p => p.type === 'text' && p.text.includes(marque)));
        if (message) return message.content.filter(p => p.type === 'image_url').map(p => p.image_url.url);
      }
      return [];
    };
    // Le côté d'une image `data:` (PNG ou JPEG), lu dans son en-tête.
    const largeur = adresse => {
      const octets = Buffer.from(adresse.split(',')[1] ?? '', 'base64');
      if (octets[0] === 0x89) return octets.readUInt32BE(16);
      const sof = octets.findIndex((o, i) => o === 0xff && [0xc0, 0xc2].includes(octets[i + 1]));
      return sof >= 0 ? octets.readUInt16BE(sof + 7) : 0;
    };
    await seules(true);
    const conversation = numero(6);
    const { corps: serie } = await api.tour(conversation, 'Deux variantes. ' + image('A lighthouse at dusk', ['A lighthouse at night, ' + DETAILS]));
    const finSerie = await api.attendre(serie.id, ['fini', 'echec', 'interrompu'], 120000);
    const ditSerie = await resultat(conversation);
    const lue = (await api.lire(`/api/gallery/${conversation}`)).corps;
    const numeros = (lue?.runs ?? []).flatMap(run => run.outputs ?? []).map(sortie => sortie.take).filter(Number.isInteger);
    const { corps: lecture } = await api.tour(conversation, `Regarde-les. {{appel:local_read_output:${JSON.stringify({ takes: numeros })}}}`);
    await api.attendre(lecture.id, ['fini', 'echec', 'interrompu'], 60000);
    const planche = await vues('Planche des prises');
    verifier('deux prises lues ensemble : une seule image, dessinée par le serveur', numeros.length === 2 && planche.length === 1 && largeur(planche[0]) === 664, `${finSerie.etat} ${ditSerie.made}/${ditSerie.asked} ${ditSerie.status ?? ''} ${numeros} ${planche.length}`);
    const { corps: video } = await api.tour(
      conversation,
      `Anime la prise ${numeros[0]}. {{appel:create_video:${JSON.stringify({ prompt: 'The lighthouse beam turns slowly over the calm sea, ' + DETAILS + ', the camera moves slowly and smoothly, ambient sound of waves, steady pace, no cuts', start_image: { take: numeros[0] } })}}}`,
    );
    const fin = await api.attendre(video.id, ['fini', 'echec', 'interrompu'], 120000);
    const vue = (await api.lire(`/api/gallery/${conversation}`)).corps?.runs?.length;
    const regardees = await vues('ce que tu viens de créer');
    verifier('en « Tout autoriser », une vidéo part seule, la page fermée, et le modèle ne la regarde pas', fin.etat === 'fini' && vue === 3 && regardees.length === 0, `${fin.etat} ${fin.fin?.erreur ?? ''} ${vue} ${regardees.length}`);
    // 27. Une création du Chat ratée : son échec est dans la conversation, et le tour va à sa fin.
    const ratee = numero(9);
    const { corps: echec } = await api.tour(ratee, 'Une image. ' + image('ÉCHEC-JUGE A paper crane'));
    const finEchec = await api.attendre(echec.id, ['fini', 'echec', 'interrompu'], 60000);
    const lueRatee = (await api.lire(`/api/history/${ratee}`)).corps;
    verifier('une création du Chat ratée : dite dans la conversation et dans la liste', finEchec.etat === 'fini' && (await resultat(ratee)).status === 'error' && Boolean(lueRatee?.echec), `${finEchec.etat} ${lueRatee?.echec}`);
    await seules(false);
  }
}

// Un modèle en ligne qui voit les images : il reçoit la copie de ce qui vient d'être créé une fois que l'utilisateur sait
// qu'elle part chez ce service, pas avant ; celui qui ne voit pas n'a que les mots. Le faux service est joint comme un proxy :
// son adresse n'est pas de cet ordinateur, et rien n'en sort.
if (MODELES) {
  const port = await new Promise(ok => {
    const libre = createServer().listen(0, '127.0.0.1', () => {
      const { port } = libre.address();
      libre.close(() => ok(port));
    });
  });
  const chezLui = join(racine, 'chez-le-service'),
    proxy = `http://127.0.0.1:${port}`;
  const service = spawn(process.execPath, [join(ici, 'faux', 'llama.mjs'), '--offline', '--host', '127.0.0.1', '--port', String(port), '--api-key', 'juge'], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, AXOLITHE_FAUX_JOURNAL: chezLui },
  });
  const avant = { HTTP_PROXY: process.env.HTTP_PROXY, NO_PROXY: process.env.NO_PROXY };
  Object.assign(process.env, { HTTP_PROXY: proxy, NO_PROXY: '127.0.0.1' });
  await serveur.tuer();
  serveur = await relancer(dossiers);
  api = client(serveur);
  const chat = numero(80);
  /** Une image faite par le modèle d'ici, puis un message au modèle en ligne : ce que son service reçoit avec lui. */
  const envoye = async (objet, vision) => {
    await api.lire('/api/remote/select', { id: null });
    await api.lire('/api/start', {});
    await pret();
    const { corps: faite } = await api.tour(chat, 'Une image. ' + image(objet));
    await api.attendre(faite.id, ['fini', 'echec', 'interrompu'], 60000);
    const { corps } = await api.lire('/api/remote/save', { preset: 'custom', name: 'Juge', baseUrl: 'http://juge.lan/v1', model: 'juge', key: 'juge', vision });
    await api.lire('/api/remote/select', { id: corps?.saved?.id });
    const { corps: tour } = await api.tour(chat, 'Merci.');
    await api.attendre(tour.id, ['fini', 'echec', 'interrompu'], 30000);
    const recues = await demandesDuChat(chezLui),
      brut = recues.at(-1) ?? '';
    return { mots: brut.includes('Créé depuis son dernier message'), images: brut.split('data:image/').length - 1, recues: recues.length };
  };
  await seules(true);
  const jamaisDit = await envoye('A blue kite', true);
  verifier('un modèle en ligne qui voit, rien de dit encore : les mots seuls partent chez son service', jamaisDit.mots && jamaisDit.images === 0, JSON.stringify(jamaisDit));
  await api.lire('/api/agent/averti', { project: 'inbox', service: 'juge.lan', images: true });
  const dit = await envoye('A green kite', true);
  verifier('… dit : la copie de la dernière image part avec le message, une fois, pas celle d’avant', dit.mots && dit.images === 1, JSON.stringify(dit));
  const aveugle = await envoye('A white kite', false);
  verifier('… celui qui ne voit pas les images garde les mots', aveugle.mots && aveugle.images === 0, JSON.stringify(aveugle));
  await seules(false);
  await api.lire('/api/remote/select', { id: null });
  service.kill();
  for (const [nom, valeur] of Object.entries(avant)) valeur === undefined ? delete process.env[nom] : (process.env[nom] = valeur);
  await serveur.tuer();
  serveur = await relancer(dossiers);
  api = client(serveur);
}

// 28-31. Une création lancée à la main (`trace`), la page fermée : le serveur l'écrit lui-même dans sa conversation,
// à sa place dès son départ, puis son dernier mot : réussie, ratée, arrêtée, ou coupée par un arrêt du serveur.
if (MODELES) {
  await api.lire('/api/start', {});
  await pret();
  const lancer = async (conversation, prompt, trace = 'studio') => {
    const proposee = (await api.lire('/api/tools/action', { name: 'create_image', conversationId: conversation, studio: true, project: 'inbox', arguments: { prompt: prompt + ', ' + DETAILS, seed: 3 } })).corps;
    return api.lire('/api/tools/execute', { requestId: proposee?.requestId, approvalToken: proposee?.approvalToken, permission: 'once', studio: true, trace });
  };
  const ecrite = async conversation => {
    for (let essai = 0; essai < 150; essai++) {
      const lue = await api.lire(`/api/history/${conversation}`);
      const dernier = lue.corps?.messages?.at(-1);
      if (lue.statut === 200 && dernier?.role === 'tool' && !dernier.content.includes('"status":"queued"')) return lue.corps;
      await pause(200);
    }
    return null;
  };
  const roles = lue => (lue?.messages ?? []).map(m => m.role).join();
  const TROIS = 'user,assistant,tool';
  const faite = numero(10);
  const parti = await lancer(faite, 'A red bicycle');
  const lueFaite = await ecrite(faite);
  verifier('une création à la main, la page fermée : écrite par le serveur', parti.statut === 202 && roles(lueFaite) === TROIS && lueFaite.messages[0].internal === true && lueFaite.messages[0].content.startsWith('Studio · Image : A red bicycle') && (await resultat(faite)).status === 'success' && !lueFaite.echec, `${parti.statut} ${roles(lueFaite)}`);
  const ratee = numero(11);
  await lancer(ratee, 'ÉCHEC-JUGE A red bicycle', 'bobine');
  const lueRatee = await ecrite(ratee);
  verifier('… ratée : écrite aussi, et la liste le dit', roles(lueRatee) === TROIS && lueRatee.messages[0].content.startsWith('Bobine · Image : ') && (await resultat(ratee)).status === 'error' && lueRatee.echec === lueRatee.messages[2].tool_call_id, `${roles(lueRatee)} ${lueRatee?.echec}`);
  const encore = await api.lire('/api/tools/again', { conversationId: ratee, callId: lueRatee?.echec });
  verifier('… et elle se relance', encore.statut === 200 && encore.corps?.requestId, String(encore.statut));
  const arretee = numero(12);
  const { corps: travail } = await lancer(arretee, 'LENT-JUGE A red bicycle');
  // Dès que l'image elle-même commence (tant que le modèle se charge, elle n'en est nulle part).
  for (let essai = 0; essai < 100 && (await api.lire('/api/tools/job')).corps?.phase !== 'creation'; essai++) await pause(200);
  const { corps: arret } = await api.lire('/api/tools/cancel', { jobId: travail?.id });
  await finDeCreation();
  const lueArretee = await ecrite(arretee);
  // Relue de la base, une part peut changer à son seizième chiffre : c'est la même.
  const memePart = Math.abs(lueArretee?.messages?.[2]?.part - arret?.part) < 1e-9;
  verifier('… arrêtée : elle le dit, et où elle en était', roles(lueArretee) === TROIS && (await resultat(arretee)).status === 'cancelled' && lueArretee.messages[2].part > 0 && memePart && !lueArretee.echec && (await prises(arretee)) === 0, `${roles(lueArretee)} ${(await resultat(arretee)).status} ${lueArretee?.messages?.[2]?.part} ${arret?.part}`);
  const coupee = numero(13);
  await pret();
  await lancer(coupee, 'LENT-JUGE A blue bicycle');
  for (let essai = 0; essai < 100 && (await api.lire('/api/tools/job')).corps?.state !== 'generating'; essai++) await pause(200);
  await serveur.tuer();
  serveur = await relancer(dossiers);
  api = client(serveur);
  const lueCoupee = await ecrite(coupee);
  verifier('… le serveur tué pendant qu’elle se fait : écrite ratée au lancement suivant, une fois', roles(lueCoupee) === TROIS && (await resultat(coupee)).status === 'error' && Boolean(lueCoupee.echec) && (await prises(coupee)) === 0, `${roles(lueCoupee)}`);
}

// 15. La vraie page ouverte pendant une réponse, le serveur tué net puis relancé sur le même port : la page reprend
// sa clé et son fil, apprend que le tour a fini (repris « interrompu » au lancement) et rend la main, ce qui était
// reçu gardé. Sans navigateur sans fenêtre, passé.
if (!navigateurPresent()) console.log('aucun navigateur sans fenêtre : la page relancée est passée.');
else {
  await api.lire('/api/start', {});
  const port = Number(new URL(serveur.url).port);
  const page = await navigateur(join(racine, 'profil'));
  const vrai = async (condition, delai) => {
    for (const fin = Date.now() + delai; Date.now() < fin; await pause(200)) if (await page.evaluer(`Boolean(${condition})`)) return true;
    return false;
  };
  try {
    await page.envoyer('Page.navigate', { url: serveur.url });
    await vrai(`document.querySelector('#prompt') && document.readyState === 'complete' && !document.querySelector('#welcome')?.hidden`, 30000);
    await pause(800);
    await page.evaluer(`(() => { const p = document.querySelector('#prompt'); p.value = 'Lentement. {{lent:60}}'; p.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await vrai(`!document.querySelector('#send').disabled`, 15000);
    await page.evaluer(`document.querySelector('#chat-form').requestSubmit(); true`);
    await vrai(`document.querySelector('#messages')?.textContent?.includes('mot2')`, 20000);
    await pause(2000);
    await serveur.tuer();
    serveur = await relancer(dossiers, port);
    api = client(serveur);
    const libre = await vrai(
      `document.querySelector('#cancel')?.hidden !== false && !document.querySelector('.message-avatar.is-thinking') && document.querySelector('.message-actions')`,
      30000,
    );
    const dit = await page.evaluer(`document.querySelector('#messages')?.textContent ?? ''`);
    verifier('la page ouverte, le serveur relancé pendant une réponse : la page rend la main', libre);
    verifier('… avec ce qui était reçu, et la coupure dite', /mot0 mot1 /.test(dit) && dit.includes('La connexion a été interrompue.'), JSON.stringify(dit.slice(-80)));
  } finally {
    await page.fermer();
  }
}

await serveur.tuer();
await cloud.fermer();
const bons = resultats.filter(r => r.vrai).length;
console.log(`\n${bons}/${resultats.length} vérifications`);
await rm(racine, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
process.exit(bons === resultats.length ? 0 : 1);
