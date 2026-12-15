// Les coupures de la boucle de l'agent, sur le serveur Rust : la page fermée au milieu d'une réponse (le tour va à sa
// fin sans elle), deux onglets sur la même conversation, le serveur tué net au milieu d'une réponse puis pendant une
// question, et relancé sur le même dossier. Rien de perdu, rien de fait deux fois (le faux modèle compte ce qu'il reçoit).
//
//   node rust/juge/coupures.mjs [--nouveau <moodix>]
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demarrer, demander, preparer } from './serveurs.mjs';

const ici = dirname(fileURLToPath(import.meta.url)),
  rust = join(ici, '..'),
  depot = join(rust, '..'),
  EXE = process.platform === 'win32' ? '.exe' : '';
const args = process.argv.slice(2),
  moodix = args.includes('--nouveau') ? args[args.indexOf('--nouveau') + 1] : join(rust, 'target', 'debug', 'moodix' + EXE),
  relais = join(rust, 'target', 'debug', 'moodix-juge-relais' + EXE);
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const resultats = [];
const verifier = (nom, vrai, detail = '') => {
  resultats.push({ nom, vrai: Boolean(vrai) });
  console.log(`${vrai ? 'oui' : 'NON'} · ${nom}${detail ? ' · ' + detail : ''}`);
};

/** Le serveur Rust relancé sur un dossier déjà repris (sans nouvelle reprise). */
async function relancer(dossiers) {
  const processus = spawn(
    moodix,
    ['serve', '--port', '0', '--data-dir', dossiers.nouvelles, '--models-dir', dossiers.modeles, '--public-dir', join(depot, 'public')],
    { cwd: depot, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'warn', MOODIX_COFFRE: 'fichier' } },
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

const recus = async dossiers => (await readdir(join(dossiers.journal, 'llama')).catch(() => [])).length;
const uuid = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

const racine = await mkdtemp(join(process.env.MOODIX_JUGE_TEMP || tmpdir(), 'coupures-'));
const dossiers = await preparer(join(racine, 'travail'), 'moteurs', { relais, faux: join(ici, 'faux') });
let serveur = await demarrer('nouveau', dossiers, { depot, moodix, fournisseurs: 'http://127.0.0.1:9' });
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

// 2. Deux onglets : le second ne lance pas un second tour, il suit celui qui tourne.
{
  const conversation = uuid(2);
  const { corps: tour } = await api.tour(conversation, 'Encore lentement. {{lent:12}}');
  await api.attendre(tour.id, ['modele']);
  const second = await api.tour(conversation, 'Un autre message, d’un second onglet.');
  verifier('deux onglets : le second message est refusé tant que le tour tourne', second.statut === 409, second.corps?.code);
  const suivi = (await api.lire(`/api/tours?conversation=${conversation}`)).corps;
  verifier('… et le second onglet trouve le tour à suivre', suivi?.tour?.id === tour.id);
  await api.attendre(tour.id, ['fini']);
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

await serveur.tuer();
const bons = resultats.filter(r => r.vrai).length;
console.log(`\n${bons}/${resultats.length} vérifications`);
await rm(racine, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
process.exit(bons === resultats.length ? 0 : 1);
