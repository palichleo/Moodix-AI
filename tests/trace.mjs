/** Ce qu'Axolithe fait pendant une réponse et ce qu'il a fait : sa ligne, la frise, la trace, l'étape qui se fait (public/chat/trace/). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { vitesseDite, vitessesLues } from '../public/chat/trace/tete.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

/** Une réponse avec son horloge : `a(ms)` l'avance, et la seconde passe si la trace l'attend. */
function reponse(t, outils = {}) {
  poserPage(t);
  let heure = 0,
    battre = null;
  const demandes = [],
    dits = [];
  const trace = traceDeReponse({
    nom: 'Axolithe',
    outils: { dire: erreur => dits.push(erreur), quandChange: () => {}, ...outils },
    now: () => heure,
    every: faire => {
      battre = faire;
      return () => (battre = null);
    },
  });
  const texte = (classe, zone = trace.tete) => zone.querySelector(classe)?.textContent ?? '';
  return {
    trace,
    demandes,
    dits,
    a(ms) {
      heure = ms;
      battre?.();
    },
    bat: () => Boolean(battre),
    clic: () => trace.tete.click(),
    /** Le temps qu'elle dit, et les vitesses montrées. */
    duree: () => texte('.tete-duree'),
    vitesses: () =>
      trace.tete.querySelector('.tete-vitesses').hidden
        ? null
        : trace.tete.querySelectorAll('.tete-vitesses span').map(part => (part.hidden ? null : part.textContent.replace(/\s/g, ' ') + (part.classList.contains('en-cours') ? ' *' : ''))),
    signe: () => trace.tete.querySelector('.tete-signe').children[0].className || trace.tete.querySelector('.tete-signe').children[0].getAttribute('class'),
    /** Les traits de la frise : leur sorte et leur part. */
    frise: () => trace.tete.querySelector('.frise').children.map(trait => [trait.dataset.trait, +trait.style.flexGrow]),
    /** Chaque ligne de la trace : son verbe, ce qu'elle vise, son bout, et si elle est ouverte. */
    lignes: () => (trace.bloc.hidden ? null : trace.bloc.children.map(dite)),
    seule: () => (trace.seule.hidden ? null : dite(trace.seule)),
    puits: rang => trace.bloc.children[rang].querySelector('.puits'),
  };
}
const dite = element =>
  element.querySelector('.ligne-verbe')
    ? [element.querySelector('.ligne-verbe').textContent, element.querySelector('.ligne-objet').textContent, element.querySelector('.ligne-bout').textContent, element.querySelector('.ligne').getAttribute('aria-expanded') === 'true'].filter(part => part !== false)
    : element.textContent;

const pense = { genre: 'pense', ms: 4000, resume: 'Un phare.' },
  lit = { genre: 'lit', ms: 300, resume: 'a.rs' },
  commande = { genre: 'commande', ms: 3000, resume: 'npm test' };
const appel = (id, genre, args, resultat) => ({ id, genre, nom: genre, arguments: JSON.stringify(args), resultat, image: null });

test('pendant qu’il travaille : la goutte, le temps, et ce qu’il fait en ce moment, d’une ligne ; la trace ne s’ouvre qu’en cliquant sa ligne', t => {
  const r = reponse(t);
  r.trace.commencer();
  assert.deepEqual([r.signe(), r.duree(), r.trace.tete.disabled, r.seule()], ['vif goutte grande', '0 s', true, null], 'rien à ouvrir encore');
  r.a(1000);
  r.trace.montrer([pense], { ...commande, ms: 0 }, 4000);
  assert.deepEqual(r.seule(), ['Lance', 'npm test', '< 1 s']);
  assert.equal(r.lignes(), null, 'la trace reste fermée');
  assert.deepEqual([r.trace.tete.disabled, r.trace.tete.getAttribute('aria-expanded')], [false, 'false']);
  r.a(4000);
  assert.deepEqual([r.seule()[2], r.duree()], ['3 s', '7 s'], 'le temps avance');
  // Ouverte, elle porte l'étape qui se fait : elle n'est plus dite deux fois.
  r.clic();
  assert.deepEqual([r.trace.tete.getAttribute('aria-expanded'), r.seule()], ['true', null]);
  assert.deepEqual(r.lignes(), [['Pensé', 'Un phare.', '4 s'], ['Lance', 'npm test', '3 s', true]]);
  r.clic();
  assert.deepEqual([r.lignes(), r.seule()], [null, ['Lance', 'npm test', '3 s']]);
  // La ligne qui se fait ouvre la trace aussi.
  r.trace.seule.querySelector('button').click();
  assert.equal(r.lignes().length, 2);
});

test('les fichiers du projet se nomment depuis son dossier, dans la trace, sur la ligne seule et dans la frise ; la bulle dit le chemin entier', t => {
  const racine = 'F:\\Projets\\site-vitrine',
    r = reponse(t, { dossier: () => racine });
  r.trace.commencer();
  r.trace.montrer([{ ...lit, resume: racine + '\\css\\style.css' }], { genre: 'ecrit', ms: 0, resume: racine + '\\index.html' }, 1000);
  assert.deepEqual(r.seule().slice(0, 2), ['Écrit', 'index.html']);
  assert.equal(r.trace.tete.querySelector('[data-trait]').dataset.tip, 'Lu · css/style.css · < 1 s');
  r.clic();
  assert.deepEqual(r.lignes().map(ligne => ligne.slice(0, 2)), [['Lu', 'css/style.css'], ['Écrit', 'index.html']]);
  const objet = r.trace.bloc.children[0].querySelector('.ligne-objet');
  objet.dire('pointerover');
  assert.equal(objet.dataset.tip, racine + '\\css\\style.css');
});

test('finie, la réponse ne montre que ses mots : l’Éclipse, le temps, la trace refermée ; rien ne bat plus', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.trace.montrer([pense], { ...commande, ms: 0 }, 4000);
  assert.equal(r.bat(), true);
  r.a(3000);
  r.trace.finir([pense, commande]);
  assert.deepEqual([r.bat(), r.seule(), r.lignes(), r.signe(), r.duree()], [false, null, null, 'icone', '7 s']);
  r.clic();
  assert.deepEqual(r.lignes(), [['Pensé', 'Un phare.', '4 s'], ['Lancé', 'npm test', '3 s']]);
  // Sans étape, il n'y a rien à ouvrir.
  const vide = reponse(t);
  vide.trace.relire({ etapes: [], bilan: { ms: 900 } });
  assert.deepEqual([vide.trace.tete.disabled, vide.duree(), vide.frise()], [true, '1 s', []]);
});

test('le temps d’une réponse est celui du serveur ; il s’arrête quand Axolithe vous attend, et rien n’est inventé quand il n’est pas connu', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.a(5000);
  r.trace.montrer([pense], { genre: 'attend', ms: 0, resume: 'npm test', accord: true }, 4200);
  assert.deepEqual([r.duree(), r.signe()], ['4 s', 'icone'], 'il vous attend : l’Éclipse');
  assert.equal(r.seule(), null, 'la demande est dite ailleurs');
  r.a(65_000);
  assert.equal(r.duree(), '4 s');
  r.trace.montrer([pense, { genre: 'attend', ms: 60_000, resume: 'npm test' }], { ...commande, ms: 0 });
  r.a(67_000);
  assert.deepEqual([r.duree(), r.signe()], ['6 s', 'vif goutte grande']);
  // Son bilan, à la fin, l'emporte.
  r.trace.finir([pense, commande]);
  r.trace.bilan({ ms: 72_000 });
  assert.equal(r.duree(), '1 min 12');
  // Une conversation d'avant n'a pas gardé son temps.
  const ancienne = reponse(t);
  ancienne.trace.relire({ etapes: [pense] });
  assert.equal(ancienne.duree(), '');
});

test('la frise : un trait par étape, large comme son temps ; celui qui se fait est vivant, un trait pâle dit qu’il en reste', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.a(1000);
  r.trace.montrer([pense, lit], { ...commande, ms: 3000 });
  assert.deepEqual(r.frise(), [['pense', 4000], ['agit', 300], ['vif', 3000], ['reste', 2000]]);
  const [premier] = r.trace.tete.querySelector('.frise').children;
  assert.equal(premier.dataset.tip, 'Pensé · 4 s');
  r.a(10_000);
  assert.deepEqual(r.frise().slice(2), [['vif', 12_000], ['reste', 4075]]);
  assert.equal(r.trace.tete.querySelector('.frise').children[0], premier, 'les traits faits restent les mêmes');
  // À peine commencée, elle a déjà de quoi se voir ; l'attente est pointillée, un raté est coupé.
  r.trace.montrer([pense, { ...commande, issue: 'echec', code: 1 }], { genre: 'attend', ms: 0, resume: 'rm a', accord: true });
  assert.deepEqual(r.frise(), [['pense', 4000], ['rate', 3000], ['attend', 50], ['reste', 2000]]);
  // Un raté tient trois places : son trou ne pousse pas les premières étapes dehors.
  const barre = r.trace.tete.querySelector('.frise');
  barre.style.setProperty = (nom, valeur) => (barre.style[nom] = valeur);
  r.trace.finir([pense, { ...commande, issue: 'echec', code: 1 }, { ...lit, issue: 'echec' }]);
  assert.equal(barre.style['--etapes'], '7');
  r.trace.finir([pense, { genre: 'genere', ms: 48_000, resume: 'Krea 2' }]);
  assert.deepEqual([r.frise(), barre.style['--etapes']], [[['pense', 4000], ['cree', 48_000]], '2']);
});

test('entre deux états, la page ouvre une pensée quand la réflexion commence et la ferme à ses mots ; le serveur a le dernier mot', t => {
  const r = reponse(t);
  r.trace.commencer();
  // Le serveur n'a pas encore dit les étapes, ou envoie autre chose qu'une liste : aucune pensée n'est inventée.
  r.trace.pense();
  r.trace.montrer(undefined, commande);
  assert.deepEqual([r.frise().map(([sorte]) => sorte), r.seule()], [['reste'], null]);
  r.trace.montrer([], null);
  r.a(1000);
  r.trace.pense();
  r.trace.pensee('L’utilisateur demande un plan.\n\nUn scénario simple.');
  r.trace.pense();
  assert.deepEqual(r.seule(), ['Pense', 'Un scénario simple.', '< 1 s'], 'on suit où il en est');
  r.a(5000);
  r.trace.reponse();
  r.trace.reponse();
  assert.equal(r.seule(), null);
  assert.deepEqual(r.frise(), [['pense', 4000], ['reste', 2000]]);
  r.trace.montrer([{ ...pense, ms: 4100 }], null);
  assert.deepEqual(r.frise()[0], ['pense', 4100], 'celle du serveur remplace celle de la page');
  // Pendant une étape, une réflexion n'en ouvre pas une autre.
  r.trace.montrer([pense], { ...lit, ms: 0 });
  r.trace.pense();
  assert.equal(r.seule()[0], 'Lit');
  // Arrêtée pendant une pensée que le serveur n'a pas dite : elle reste, avec son temps et son texte.
  r.trace.montrer([pense], null);
  r.trace.pense();
  r.trace.pensee('Encore un mot.');
  r.a(8000);
  r.trace.finir();
  r.clic();
  assert.deepEqual(r.lignes(), [['Pensé', 'Un phare.', '4 s'], ['Pensé', 'Encore un mot.', '3 s']]);
  r.trace.pense();
  assert.equal(r.lignes().length, 2, 'finie, plus rien ne s’ouvre');
});

test('une pensée se lit entière en ouvrant sa ligne ; celle qui n’a pas gardé son texte ne s’ouvre pas', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.trace.montrer([], { ...pense, ms: 0 });
  r.trace.pensee('Un phare.\nHorizon bas.');
  r.trace.penseeFinie('Un phare.\nHorizon bas.');
  r.trace.montrer([pense, { genre: 'pense', ms: 900, resume: 'Jetée.' }], null);
  r.clic();
  const [premiere, seconde] = r.trace.bloc.children.map(ligne => ligne.querySelector('button'));
  assert.deepEqual([premiere.disabled, seconde.disabled], [false, true]);
  premiere.click();
  assert.deepEqual(r.puits(0).querySelectorAll('p').map(ligne => ligne.textContent), ['Un phare.', 'Horizon bas.']);
  // Vous l'avez ouverte : elle le reste quand la suite arrive, et quand la réponse finit.
  r.trace.montrer([pense, { genre: 'pense', ms: 900, resume: 'Jetée.' }], { ...lit, ms: 0 });
  r.trace.finir([pense, { genre: 'pense', ms: 900, resume: 'Jetée.' }, lit]);
  assert.equal(r.trace.bloc.children[0].querySelector('button'), premiere);
  assert.equal(r.puits(0).querySelectorAll('p').length, 2);
  premiere.click();
  assert.equal(r.puits(0), null);
});

test('la dernière étape qui montre ce qu’elle fait est ouverte jusqu’à ce que la suivante ait de quoi montrer ; votre choix l’emporte', t => {
  const r = reponse(t);
  r.clic();
  r.trace.commencer();
  r.trace.montrer([pense], { ...commande, ms: 0, appel: 'a', sortie: 'ok 1' });
  assert.equal(r.lignes()[1][3], true);
  r.trace.sortie('a', '\nok 2');
  r.trace.sortie('autre', '\njamais');
  assert.deepEqual(r.puits(1).querySelectorAll('div').filter(ligne => ligne.parentElement.classList.contains('journal')).map(ligne => ligne.textContent), ['$ npm test', 'ok 1', 'ok 2']);
  // Une lecture ne montre rien d'elle-même : la commande reste ouverte derrière elle.
  r.trace.montrer([pense, commande], { ...lit, ms: 0 });
  assert.deepEqual(r.lignes().map(ligne => ligne[3] === true), [false, true, false]);
  // Un allègement commence : c'est lui qu'on regarde.
  const allege = { genre: 'allege', ms: 0, resume: '', compact: { avant: 118_000, apres: 31_000 } };
  r.trace.montrer([pense, commande, lit], allege);
  assert.deepEqual(r.lignes().map(ligne => ligne[3] === true), [false, false, false, true]);
  // Vous le repliez : il le reste.
  r.trace.bloc.children[3].querySelector('button').click();
  r.a(2000);
  assert.deepEqual(r.lignes().map(ligne => ligne[3] === true), [false, false, false, false]);
  // À la fin, ce qui s'était ouvert tout seul se replie.
  const s = reponse(t);
  s.clic();
  s.trace.commencer();
  s.trace.montrer([], { ...commande, ms: 0 });
  s.trace.finir([commande]);
  assert.deepEqual(s.lignes(), [['Lancé', 'npm test', '3 s']]);
});

test('ce qu’une étape a fait exactement se lit au serveur, une seule fois ; s’il ne répond pas, il le dit et la ligne reste fermée', async t => {
  const demandes = [];
  let refuse = true;
  const r = reponse(t, {
    lire: async (id, genre) => {
      demandes.push([id, genre]);
      if (refuse) throw new Error('Le serveur ne répond pas.');
      return appel(id, genre, { path: 'a.rs' }, '1: fn main() {}');
    },
  });
  r.trace.relire({ etapes: [{ ...lit, appel: 'a1' }], bilan: { ms: 900 } });
  r.clic();
  const bouton = r.trace.bloc.children[0].querySelector('button');
  bouton.click();
  await attendre();
  assert.deepEqual([r.dits, r.puits(0)], [['Le serveur ne répond pas.'], null]);
  refuse = false;
  bouton.click();
  await attendre();
  assert.equal(r.puits(0).textContent, 'fn main() {}');
  bouton.click();
  bouton.click();
  await attendre();
  assert.deepEqual([demandes.length, r.puits(0).textContent], [2, 'fn main() {}']);
});

test('une commande qui finit garde ce qu’elle montrait jusqu’à ce que son contenu entier arrive ; sans lui, elle le garde', async t => {
  for (const repond of [true, false]) {
    const demandes = [],
      r = reponse(t, { lire: async id => (demandes.push(id), repond ? appel(id, 'commande', { command: 'npm test' }, 'ok 1\nok 2\nok 3') : Promise.reject(new Error('non'))) });
    r.clic();
    r.trace.commencer();
    r.trace.montrer([], { ...commande, ms: 0, appel: 'a', sortie: 'ok 1' });
    const puits = r.puits(0);
    r.trace.montrer([{ ...commande, appel: 'a' }], { ...lit, ms: 0 });
    assert.equal(r.puits(0), puits, 'elle ne se referme pas entre les deux');
    assert.deepEqual([puits.textContent, r.lignes()[0][3]], ['$ npm testok 1', true]);
    r.a(1000);
    r.a(2000);
    await attendre();
    assert.deepEqual([demandes, r.puits(0), puits.textContent, r.dits], [['a'], puits, repond ? '$ npm testok 1ok 2ok 3' : '$ npm testok 1', []]);
  }
  // Son contenu demandé d'office n'est pas venu : un clic le redemande.
  let refuse = true;
  const u = reponse(t, { lire: async id => (refuse ? Promise.reject(new Error('non')) : appel(id, 'commande', { command: 'npm test' }, 'ok 1')) });
  u.trace.commencer();
  u.trace.montrer([{ ...commande, appel: 'a' }], null);
  u.clic();
  await attendre();
  refuse = false;
  u.trace.bloc.children[0].querySelector('button').click();
  await attendre();
  assert.deepEqual([u.puits(0)?.textContent, u.dits], ['$ npm testok 1', []]);
  // Pas encore vue (la page arrive en route) : elle s'ouvre quand son contenu est là.
  const s = reponse(t, { lire: async id => appel(id, 'commande', { command: 'npm test' }, 'ok 1') });
  s.clic();
  s.trace.montrer([{ ...commande, appel: 'a' }], null);
  assert.equal(s.puits(0), null);
  await attendre();
  assert.equal(s.puits(0).textContent, '$ npm testok 1');
});

test('une étape refusée ne s’ouvre pas ; l’outil inventé est dit raté ; une création et vos réponses n’ont pas de ligne seule', t => {
  const r = reponse(t);
  r.trace.relire({ etapes: [{ ...commande, resume: 'rm a', issue: 'refuse' }, { genre: 'inconnu', ms: 0, resume: 'danse', issue: 'echec' }, { genre: 'attend', ms: 9000, resume: 'rm a' }] });
  r.clic();
  assert.deepEqual(r.lignes(), [['Lancer', 'rm a', 'Refusé'], ['Appelé', 'un outil qui n’existe pas', 'Échec']]);
  assert.ok(r.trace.bloc.children.every(ligne => ligne.querySelector('button').disabled));
  assert.ok(r.trace.bloc.children[0].classList.contains('barree'));
  const s = reponse(t);
  s.trace.commencer();
  // Sa création se montre déjà dans la réponse ; ce qu'Axolithe attend de vous est posé à côté.
  for (const etape of [{ genre: 'genere', ms: 0, resume: 'Krea 2' }, { genre: 'attend', ms: 0, resume: '', reponse: true }]) {
    s.trace.montrer([], etape);
    assert.equal(s.seule(), null, etape.genre);
  }
  s.trace.montrer([], { genre: 'attend', ms: 0, resume: 'son tour' });
  assert.deepEqual(s.seule(), ['Attend', 'son tour', '< 1 s']);
  // Une création qui attend derrière une autre : son cadre le dit, la ligne reste dans la trace dépliée.
  s.trace.montrer([], { genre: 'attend', ms: 0, resume: 'la fin de la création', appel: 'a1' });
  assert.equal(s.seule(), null);
  s.clic();
  assert.deepEqual(s.lignes(), [['Attend', 'la fin de la création', '< 1 s']]);
  s.clic();
  // Toutes les réponses en pause, sans création à elle : rien d'autre ne le dit.
  s.trace.montrer([], { genre: 'attend', ms: 0, resume: 'la fin de la création' });
  assert.deepEqual(s.seule(), ['Attend', 'la fin de la création', '< 1 s']);
});

test('les tokens par seconde : en direct, puis en moyenne ; un seul quand le fournisseur ne donne pas l’autre', t => {
  assert.deepEqual([vitesseDite(58), vitesseDite(1760).replace(/\s/g, ' '), vitesseDite(60.6)], ['58', '1 760', '61']);
  assert.deepEqual(vitessesLues({ prompt_per_second: 0, predicted_per_second: 61 }), { lus: null, ecrits: 61 });
  for (const rien of [null, undefined, {}, { prompt_per_second: 'vite' }, { predicted_per_second: -1 }]) assert.equal(vitessesLues(rien), null);
  const r = reponse(t);
  r.trace.commencer();
  r.trace.vitesses(undefined);
  r.trace.vitesses({});
  assert.equal(r.vitesses(), null, 'rien avant qu’elles soient connues');
  // Il lit : son avancée, et rien d'écrit encore.
  r.trace.vitesses(undefined, { processed: 3000, total: 9000, cache: 1000, time_ms: 1000 });
  assert.deepEqual(r.vitesses(), ['2 000 *', '–']);
  // Il écrit ; une vitesse qu'un morceau ne dit pas garde la dernière.
  r.trace.vitesses({ prompt_per_second: 3200.4, predicted_per_second: 70 });
  r.trace.vitesses({ predicted_per_second: 73.2 });
  assert.deepEqual(r.vitesses(), ['3 200', '73 *']);
  // Il lance une commande : elles restent, aucune ne se fait.
  r.trace.montrer([pense], { ...commande, ms: 0 });
  assert.deepEqual(r.vitesses(), ['3 200', '73']);
  // Il lit la suite : ce qu'il a écrit juste avant reste dit ; un premier jeton n'a pas de vitesse.
  r.trace.vitesses(undefined, { processed: 3000, total: 9000, cache: 1000, time_ms: 500 });
  assert.deepEqual(r.vitesses(), ['4 000 *', '73']);
  r.trace.vitesses({ prompt_per_second: 3200, predicted_n: 1, predicted_per_second: 1_000_000 });
  assert.deepEqual(r.vitesses(), ['3 200', '73 *']);
  // Fini : la moyenne, et plus rien ne la change.
  r.trace.finir([pense, commande]);
  r.trace.bilan({ ms: 42_000, lus: 3000, ecrits: 71 });
  r.trace.vitesses({ prompt_per_second: 1, predicted_per_second: 1 });
  assert.deepEqual([r.vitesses(), r.duree()], [['3 000', '71'], '42 s']);
  const distant = reponse(t);
  distant.trace.relire({ etapes: [], bilan: { ms: 42_000, ecrits: 61 } });
  assert.deepEqual(distant.vitesses(), [null, '61']);
  const muet = reponse(t);
  muet.trace.relire({ etapes: [], bilan: { ms: 42_000 } });
  assert.equal(muet.vitesses(), null);
});

test('une vitesse connue une fois reste dite : la moyenne du serveur pour une page qui revient, la dernière quand la fin n’en dit qu’une', t => {
  const r = reponse(t);
  r.trace.montrer([pense], { ...commande, ms: 0 }, 4000, { lus: 1500, ecrits: 40 });
  assert.deepEqual([r.vitesses(), r.duree()], [['1 500', '40'], '4 s'], 'la page revient pendant une commande');
  r.trace.montrer([pense], null, 4000, { ecrits: 42 });
  assert.deepEqual(r.vitesses(), ['1 500', '42'], 'un modèle en ligne : sa moyenne à chaque passe');
  r.trace.vitesses({ predicted_n: 9, predicted_per_second: 60 });
  r.trace.montrer([pense], { ...commande, ms: 0 }, 5000, { lus: 1400, ecrits: 41 });
  assert.deepEqual(r.vitesses(), ['1 400', '60'], 'ce que le moteur vient de dire l’emporte');
  r.trace.finir([pense]);
  r.trace.bilan({ ms: 6000, ecrits: 50 });
  assert.deepEqual(r.vitesses(), ['1 400', '50']);
});

test('« Attend son tour » ne compte pas dans le temps de la réponse, comme au serveur : il ne recule jamais', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.a(1000);
  r.trace.montrer([], { genre: 'attend', ms: 0, resume: 'son tour' }, 1000);
  r.a(31_000);
  assert.equal(r.duree(), '1 s');
  r.trace.montrer([{ genre: 'attend', ms: 30_000, resume: 'son tour' }], null, 1000);
  r.a(33_000);
  assert.equal(r.duree(), '3 s');
});

test('un tour relu dans sa conversation : ses étapes avec leurs textes et leurs appels, sans rien demander au serveur', t => {
  const r = reponse(t, { lire: () => assert.fail('tout est déjà là') });
  r.trace.relire({
    etapes: [pense, { ...commande, appel: 'a' }, { ...lit, appel: 'b' }],
    pensees: ['Un phare.\nHorizon bas.'],
    appels: [appel('a', 'commande', { command: 'npm test' }, '12 réussis'), appel('b', 'lit', { path: 'a.rs' }, '1: fn')],
    bilan: { ms: 72_000 },
  });
  r.clic();
  for (const ligne of r.trace.bloc.children) ligne.querySelector('button').click();
  assert.deepEqual([0, 1, 2].map(rang => r.puits(rang).textContent), ['Un phare.Horizon bas.', '$ npm test12 réussis', 'fn']);
});

test('une commande bavarde se suit jusqu’au bout, sans redessiner la trace à chaque mot', t => {
  let dessins = 0;
  const r = reponse(t, { dossier: () => (dessins++, '') });
  r.trace.commencer();
  r.trace.montrer([], { ...commande, ms: 0, appel: 'a', sortie: 'début\n' });
  r.clic();
  dessins = 0;
  for (let rang = 0; rang < 4000; rang++) r.trace.sortie('a', `ligne numéro ${rang}\n`);
  assert.equal(dessins, 1);
  r.a(1000);
  assert.ok(r.puits(0).textContent.endsWith('ligne numéro 3999'));
  r.trace.sortie('a', 'encore une\n');
  r.a(2000);
  assert.ok(r.puits(0).textContent.endsWith('encore une'), 'au-delà de ce qu’elle garde, elle avance toujours');
});

test('au clavier, la ligne seule ouvre la trace et passe la main à celle qui la referme', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.trace.montrer([pense], { ...commande, ms: 0 });
  r.trace.seule.querySelector('button').click();
  assert.deepEqual([r.lignes().length, document.activeElement === r.trace.tete], [2, true]);
});

test('ses sous-agents ont leur place dans la trace, là où il les a lancés', t => {
  poserPage(t);
  const lignes = new Map();
  const r = reponse(t, {
    sousAgent: id => {
      if (!lignes.has(id)) {
        const element = document.createElement('div');
        element.textContent = 'Sous-agent ' + id;
        lignes.set(id, element);
      }
      return [lignes.get(id)];
    },
  });
  r.trace.commencer();
  r.trace.montrer([pense], null);
  r.trace.delegue('s1');
  r.trace.delegue('s1');
  r.trace.montrer([pense, lit], { ...commande, ms: 0 });
  assert.deepEqual(r.seule(), ['Lance', 'npm test', '< 1 s']);
  r.clic();
  assert.deepEqual(r.lignes().map(ligne => ligne[0]), ['Pensé', 'S', 'Lu', 'Lance']);
  assert.equal(r.lignes()[1], 'Sous-agent s1');
  // Dits aussi par l'étape qui se fait : une seule fois.
  r.trace.montrer([pense], { genre: 'delegue', ms: 0, resume: 'Tests', appels: ['s1'] });
  assert.deepEqual(r.lignes().map(ligne => ligne[0]), ['Pensé', 'S']);
  r.trace.montrer([pense, lit], { ...commande, ms: 0 });
  // Sans temps connu, ils n'ont pas de trait ; dits par le serveur avec le leur, si.
  assert.deepEqual(r.frise().map(([sorte]) => sorte), ['pense', 'agit', 'vif', 'reste']);
  r.trace.finir([pense, { genre: 'delegue', ms: 9000, resume: '', appels: ['s1'] }, lit]);
  assert.deepEqual([r.frise().length, r.lignes()[1]], [3, 'Sous-agent s1']);
});

test('pendant que son modèle se charge, sa ligne le dit à la place de la frise', t => {
  const r = reponse(t);
  r.trace.commencer();
  r.trace.charge('Le modèle se charge · 0:42 · 35 %');
  assert.deepEqual([r.trace.tete.querySelector('.tete-charge').textContent, r.trace.tete.querySelector('.frise').hidden], ['Le modèle se charge · 0:42 · 35 %', true]);
  r.trace.charge('');
  assert.deepEqual([r.trace.tete.querySelector('.tete-charge').hidden, r.trace.tete.querySelector('.frise').hidden], [true, false]);
});
