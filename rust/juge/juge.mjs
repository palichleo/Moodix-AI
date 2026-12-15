// Le juge : les mêmes demandes à l'ancien et au nouveau serveur, les réponses comparées une fois normalisées.
//
//   node rust/juge/juge.mjs                   ancien (server.mjs) contre nouveau (rust/target/debug/moodix)
//   node rust/juge/juge.mjs --stabilite       ancien contre ancien : prouve que la normalisation suffit
//   options : --nouveau <programme>  --scenario systeme,donnees  --rapport <fichier.json>  --garder
//   Une étape peut écarter ce qu'une partie pas encore portée dit dans sa réponse : `sans: ['runner']`.
//   MOODIX_JUGE_TEMP : où mettre les dossiers de travail (sinon le dossier temporaire du système).
//
// Les moteurs sont de faux programmes (faux/), lancés par les deux serveurs comme les vrais, par le relais
// (rust/juge/relais) copié sous le nom du vrai. Une route que le nouveau serveur n'a pas encore portée (501,
// `route-non-portee`) est comptée à part, jamais comme un succès. Un outil de développement : il partira avec Node.
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { demarrer, demander, preparer } from './serveurs.mjs';
import { lancerDistant } from './faux/distant.mjs';
import * as normaliser from './normaliser.mjs';

const ici = dirname(fileURLToPath(import.meta.url)),
  rust = join(ici, '..'),
  depot = join(rust, '..'),
  EXE = process.platform === 'win32' ? '.exe' : '';
const SCENARIOS = ['systeme', 'donnees', 'reprise', 'machine', 'modeles', 'moteurs', 'creation', 'agent', 'medias', 'installation'];

function options(args) {
  const valeur = nom => (args.includes(nom) ? args[args.indexOf(nom) + 1] : null);
  return {
    stabilite: args.includes('--stabilite'),
    garder: args.includes('--garder'),
    nouveau: valeur('--nouveau') ?? join(rust, 'target', 'debug', 'moodix' + EXE),
    scenarios: valeur('--scenario')?.split(',') ?? SCENARIOS,
    rapport: valeur('--rapport'),
  };
}

/** Le relais (et le nouveau serveur) compilés s'ils manquent. */
function compiler(choix) {
  const relais = join(rust, 'target', 'debug', 'moodix-juge-relais' + EXE);
  const paquets = ['-p', 'moodix-juge-relais', ...(choix.stabilite || existsSync(choix.nouveau) ? [] : ['-p', 'moodix'])];
  if (!existsSync(relais) || paquets.length > 2) {
    const fait = spawnSync('cargo', ['build', ...paquets], { cwd: rust, stdio: 'inherit' });
    if (fait.status !== 0) throw new Error('cargo build a échoué');
  }
  return relais;
}

/** Remplace les `{{nom}}` par les valeurs gardées par ce serveur. */
function remplir(texte, valeurs) {
  return texte.replace(/\{\{(\w+)\}\}/g, (_, nom) => {
    if (!(nom in valeurs)) throw Object.assign(new Error(`valeur {{${nom}}} jamais gardée`), { manque: true });
    return String(valeurs[nom]);
  });
}

function lire(reponse) {
  const type = String(reponse.entetes['content-type'] ?? '');
  const texte = reponse.corps.toString('utf8');
  if (type.startsWith('application/json')) {
    try {
      return { type: 'json', donnee: JSON.parse(texte) };
    } catch {
      return { type: 'texte', donnee: texte };
    }
  }
  return { type: type.startsWith('text/') || type.includes('javascript') ? 'texte' : 'octets', donnee: texte };
}

const ENTETES_COMPARES = ['content-type', 'cache-control', 'content-security-policy', 'x-content-type-options', 'referrer-policy'];

/** Joue une étape sur un serveur : sa réponse normalisée. */
async function jouer(serveur, etape, ctx, valeurs, environnement) {
  const decrite = typeof etape === 'function' ? etape(environnement) : etape;
  // Ce que l'étape fait d'abord sur le disque du serveur joué (un fichier effacé à la main).
  if (decrite.avant) await decrite.avant();
  if (decrite.pause) {
    await new Promise(ok => setTimeout(ok, decrite.pause));
    return null;
  }
  // Un corps d'octets (un son) part tel quel.
  const corps =
    decrite.corps === undefined
      ? null
      : Buffer.isBuffer(decrite.corps)
        ? decrite.corps
        : remplir(typeof decrite.corps === 'string' ? decrite.corps : JSON.stringify(decrite.corps), valeurs);
  const entetes = {
    ...(decrite.sansCle ? {} : { Authorization: 'Bearer ' + serveur.jeton }),
    ...(corps !== null ? { 'Content-Type': 'application/json' } : {}),
    ...decrite.entetes,
  };
  const chemin = remplir(decrite.chemin, valeurs);
  let reponse = await demander(serveur.url, { methode: decrite.methode ?? 'GET', chemin, entetes, corps });
  // Attendre un état (le modèle prêt) : la même demande, refaite jusqu'à ce qu'il vienne.
  const fin = Date.now() + (decrite.attendre?.delai ?? 0);
  while (decrite.attendre && Date.now() < fin && !decrite.attendre.jusqua(lire(reponse).donnee)) {
    await new Promise(ok => setTimeout(ok, 200));
    reponse = await demander(serveur.url, { methode: decrite.methode ?? 'GET', chemin, entetes, corps });
  }
  const lu = lire(reponse);
  for (const [nom, prendre] of Object.entries(decrite.garder ?? {}))
    try {
      valeurs[nom] = prendre(lu.donnee);
    } catch {
      // Rien à garder (une route pas portée) : les étapes qui en dépendent le diront.
    }
  const nonPortee = reponse.statut === 501 && lu.type === 'json' && lu.donnee?.code === 'route-non-portee';
  const vu = lu.type === 'json' ? normaliser.valeur(lu.donnee, ctx) : normaliser.texte(lu.donnee, ctx);
  // Ce qu'une autre partie dit dans la même réponse et qui n'est pas encore portée (`sans: ['runner', 'status.runner']`).
  for (const chemin of decrite.sans ?? []) {
    const cles = chemin.split('.'),
      derniere = cles.pop(),
      parent = cles.reduce((objet, cle) => (objet && typeof objet === 'object' ? objet[cle] : undefined), vu);
    if (parent && typeof parent === 'object') delete parent[derniere];
  }
  return {
    nom: decrite.nom ?? `${decrite.methode ?? 'GET'} ${decrite.chemin}`,
    statut: reponse.statut,
    entetes: Object.fromEntries(ENTETES_COMPARES.map(nom => [nom, reponse.entetes[nom] ?? null])),
    type: lu.type,
    corps: vu,
    nonPortee,
    seulStatut: decrite.seulStatut === true,
  };
}

/** Ce que les faux moteurs d'un serveur ont reçu, normalisé : { llama: [...], python: [...], distant: [...] }. */
async function journaux(dossiers, noms, ctx) {
  const lus = {};
  for (const nom of noms) {
    const dossier = join(dossiers.journal, nom);
    const fichiers = existsSync(dossier) ? (await readdir(dossier)).sort() : [];
    lus[nom] = [];
    for (const fichier of fichiers) {
      const brut = await readFile(join(dossier, fichier), 'utf8');
      lus[nom].push(normaliser.texte(brut, ctx));
    }
  }
  return lus;
}

/** Un scénario sur un serveur d'une sorte : ses réponses et ce que ses faux moteurs ont reçu. */
async function derouler(scenario, sorte, choix, racine, relais) {
  const dossier = await mkdtemp(join(racine, `${scenario.nom}-${sorte}-`));
  const dossiers = await preparer(dossier, scenario.preparation ?? 'vide', { relais, faux: join(ici, 'faux') });
  const distant = await lancerDistant(dossiers.journal);
  const serveur = await demarrer(sorte === 'nouveau' ? 'nouveau' : 'ancien', dossiers, { depot, moodix: choix.nouveau });
  const ctx = normaliser.contexte([
    [dossiers.donnees, '<donnees>'],
    // La base du nouveau serveur, faite par sa reprise du dossier préparé : les mêmes données pour la page.
    [dossiers.nouvelles, '<donnees>'],
    [dossiers.modeles, '<modeles>'],
    [dossiers.bin, '<bin>'],
    [dossiers.journal, '<journal>'],
    [dossiers.racine, '<travail>'],
    [depot, '<depot>'],
    [distant.adresse, '<distant>'],
  ]);
  const environnement = { distant: distant.adresse, dossiers };
  const valeurs = {};
  const reponses = [];
  try {
    for (const etape of scenario.etapes) {
      try {
        const reponse = await jouer(serveur, etape, ctx, valeurs, environnement);
        if (reponse) reponses.push(reponse);
      } catch (erreur) {
        reponses.push({ nom: etape.nom ?? etape.chemin ?? '(étape)', erreur: String(erreur.message ?? erreur), manque: erreur.manque === true });
      }
    }
  } finally {
    await serveur.fermer();
    await distant.fermer();
  }
  const recus = await journaux(dossiers, scenario.journaux ?? [], ctx);
  if (!choix.garder) await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  return { reponses, recus };
}

function comparer(scenario, a, b) {
  const etapes = [];
  for (let rang = 0; rang < Math.max(a.reponses.length, b.reponses.length); rang++) {
    const ancien = a.reponses[rang],
      nouveau = b.reponses[rang],
      nom = ancien?.nom ?? nouveau?.nom;
    // Une étape qui dépend d'une valeur qu'une route pas encore portée n'a pas donnée : pas portée non plus.
    if (ancien && !ancien.erreur && nouveau?.manque) {
      etapes.push({ nom, verdict: 'non portée', detail: nouveau.erreur });
      continue;
    }
    if (!ancien || !nouveau || ancien.erreur || nouveau.erreur) {
      etapes.push({ nom, verdict: 'erreur', detail: ancien?.erreur ?? nouveau?.erreur ?? 'étape manquante' });
      continue;
    }
    if (nouveau.nonPortee && !ancien.nonPortee) {
      etapes.push({ nom, verdict: 'non portée', statuts: [ancien.statut, nouveau.statut] });
      continue;
    }
    const ecart =
      ancien.statut !== nouveau.statut
        ? { chemin: 'statut', ancien: ancien.statut, nouveau: nouveau.statut }
        : ancien.seulStatut
          ? null
          : (normaliser.difference(ancien.entetes, nouveau.entetes, 'en-têtes') ??
            normaliser.difference(ancien.corps, nouveau.corps, 'corps'));
    const statuts = [ancien.statut, nouveau.statut];
    etapes.push(ecart ? { nom, verdict: 'différente', statuts, detail: ecart } : { nom, verdict: 'identique', statuts });
  }
  for (const nom of scenario.journaux ?? []) {
    const ecart = normaliser.difference(a.recus[nom], b.recus[nom], `reçu par ${nom}`);
    etapes.push(ecart ? { nom: `reçu par le faux ${nom}`, verdict: 'différente', detail: ecart } : { nom: `reçu par le faux ${nom}`, verdict: 'identique' });
  }
  return etapes;
}

const court = valeur => {
  const texte = typeof valeur === 'string' ? valeur : JSON.stringify(valeur);
  return texte === undefined ? 'absent' : texte.length > 160 ? texte.slice(0, 160) + '…' : texte;
};

async function principal() {
  const choix = options(process.argv.slice(2));
  const relais = compiler(choix);
  const racine = process.env.MOODIX_JUGE_TEMP ?? join(tmpdir(), 'moodix-juge');
  await mkdir(racine, { recursive: true });
  const rapport = { mode: choix.stabilite ? 'ancien contre ancien' : 'ancien contre nouveau', scenarios: {} };
  const totaux = { identique: 0, différente: 0, 'non portée': 0, erreur: 0 };
  for (const nom of choix.scenarios) {
    const scenario = (await import(pathToFileURL(join(ici, 'scenarios', nom + '.mjs')).href)).default;
    const a = await derouler(scenario, 'ancien', choix, racine, relais);
    const b = await derouler(scenario, choix.stabilite ? 'ancien' : 'nouveau', choix, racine, relais);
    const etapes = comparer(scenario, a, b);
    rapport.scenarios[nom] = etapes;
    const compte = { identique: 0, différente: 0, 'non portée': 0, erreur: 0 };
    for (const etape of etapes) compte[etape.verdict] += 1;
    for (const [cle, n] of Object.entries(compte)) totaux[cle] += n;
    console.log(`\n${nom} : ${Object.entries(compte).map(([cle, n]) => `${n} ${cle}`).join(', ')}`);
    for (const etape of etapes.filter(etape => etape.verdict === 'différente' || etape.verdict === 'erreur'))
      console.log(
        `  ${etape.verdict} · ${etape.nom}` +
          (etape.detail?.chemin ? ` · ${etape.detail.chemin} : ${court(etape.detail.ancien)} ≠ ${court(etape.detail.nouveau)}` : ` · ${court(etape.detail)}`),
      );
  }
  console.log(`\n${rapport.mode} — ${Object.entries(totaux).map(([cle, n]) => `${n} ${cle}`).join(', ')}`);
  rapport.totaux = totaux;
  if (choix.rapport) await writeFile(choix.rapport, JSON.stringify(rapport, null, 2));
  // Ancien contre ancien, tout doit être identique ; ancien contre nouveau, le juge rend compte sans échouer.
  if (choix.stabilite && (totaux.différente || totaux.erreur)) process.exitCode = 1;
}

await principal();
