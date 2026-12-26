/** Un film dans le Chat (public/chat/film/) : il s'écrit, attend, se crée, se lit ; et la même bobine dans les deux vues. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { leBouton, poserPage } from './fixtures/page.mjs';
import { tourParLeServeur } from '../public/tours.mjs';

// Ce qui vient à l'écran (creations/vue.mjs) prend son observateur au chargement : le nôtre est posé avant, et dit ce qu'on voit.
const regardes = new Map();
globalThis.IntersectionObserver = class {
  constructor(change) {
    this.change = change;
  }
  observe(element) {
    regardes.set(element, this.change);
  }
};
const { filmsDuChat } = await import('../public/chat/film/films.mjs');
const { dureesDuGeste } = await import('../public/chat/film/duree-de-plan.mjs');
const { filmGarde, filmPose } = await import('../public/chat/film/garde.mjs');
const { fileDesDemandes } = await import('../public/chat/demandes/file.mjs');
const { plusProche } = await import('../public/studio/duree.mjs');

/** Laisse finir tout ce qui n'attend pas l'heure. */
const souffle = async () => {
  for (let tour = 0; tour < 40; tour++) await new Promise(setImmediate);
};
/** L'heure de l'essai : avant `monter`, pour qu'elle soit rendue avant que la page ne s'en aille. */
function horloge(t) {
  t.after(() => t.mock.timers.reset());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return async (ms = 0) => {
    await souffle();
    t.mock.timers.tick(ms);
    await souffle();
  };
}
const voir = (element, vu = true) => regardes.get(element)?.([{ target: element, isIntersecting: vu }]);

// ---------- ce que le serveur dit d'un film
const BOBINE = { projet: 'p1', id: 'b1', name: 'Le gardien du phare' };
const TEXTES = ['Le phare au crépuscule, la mer se retire', 'La nuit tombe, le faisceau commence à tourner', 'La lampe s’allume derrière la vitre'],
  DUREES = [8, 6.04, 5];
const prise = numero => ({ conversation: 'c1', id: `r${numero}`, index: 0, take: numero, largeur: 1344, hauteur: 768, apercu: `/vignette/${numero}`, adresse: `/media/${numero}` });
const plan = (rang, etat = 'a-creer', plus = {}) => ({ id: `plan${rang}`, rang, prompt: TEXTES[rang - 1], secondes: DUREES[rang - 1], etat, ...(etat === 'fait' ? { prise: prise(rang) } : {}), ...plus });
const reglage = (cle, choisi, ...autres) => ({ cle, mot: choisi, liste: [{ mot: choisi, choisi: true }, ...autres.map(mot => ({ mot, change: { [cle]: mot } }))] });
const CHOIX = [reglage('modele', 'LTX 2.5', 'Wan 2.2'), reglage('format', '16:9', '1:1'), reglage('taille', '1344 × 768')];
/** La vue du film : un état par plan. */
const vueDe = (etats, plus = {}) => {
  const plans = etats.map((etat, rang) => (typeof etat === 'string' ? plan(rang + 1, etat) : { ...plan(rang + 1), ...etat }));
  return { projet: 'p1', id: 'b1', name: BOBINE.name, revision: '01', secondes: plans.reduce((somme, un) => somme + un.secondes, 0), choix: CHOIX, durees: { min: 1, max: 20 }, plans, ...plus };
};
const refus = (status, phrase) => Object.assign(new Error(phrase), { status });

/** Un faux serveur : le film tel qu'il le tient, et tout ce qui lui est demandé. */
function serveur() {
  const dit = { vue: null, travail: null, file: { pause: false, elements: [] }, routes: {}, envoyes: [] };
  dit.api = async (adresse, corps) => {
    dit.envoyes.push([adresse, corps]);
    let reponse;
    if (Object.hasOwn(dit.routes, adresse)) reponse = await dit.routes[adresse](corps);
    else if (adresse === 'film?projet=p1&id=b1') {
      if (!dit.vue) throw refus(404, 'Cette bobine n’existe plus.');
      reponse = dit.vue;
    } else if (adresse === 'tools/job') reponse = dit.travail;
    else if (adresse === 'file') reponse = dit.file;
    else if (/^(?:file\/(?:film|retirer|relancer)|tools\/cancel)$/.test(adresse)) reponse = {};
    else if (/^gallery\/c1\/r\d$/.test(adresse)) reponse = { id: adresse.slice(-2), conversationId: 'c1', outputs: [{}] };
    else throw new Error('Route inattendue : ' + adresse);
    return { json: async () => structuredClone(reponse) };
  };
  /** Ce qui est parti à cette adresse. */
  dit.partis = adresse => dit.envoyes.filter(([route, corps]) => route === adresse && corps !== undefined).map(([, corps]) => corps);
  dit.lectures = () => dit.envoyes.filter(([route]) => route.startsWith('film?')).length;
  return dit;
}

/** Le fil d'une conversation, la file de ce qui vous attend, les films branchés sur les événements du serveur. */
function monter(t, options = {}) {
  const page = poserPage(t),
    fil = document.createElement('div'),
    racine = document.createElement('div'),
    s = serveur(),
    ecoutes = {},
    ouvertes = [],
    notes = [],
    gardes = [],
    attendus = [];
  page.corps.append(fil, racine);
  const demandes = fileDesDemandes({ racine }),
    films = filmsDuChat({
    projetDe: () => 'p1',
      api: s.api,
      demandes,
      voir: (record, index) => ouvertes.push([record.id, index]),
      studio: { ouvrir: bobine => ouvertes.push(['studio', bobine.id]), montre: () => false, ...options.studio },
      garder: async (...garde) => void gardes.push(garde),
      titreDe: () => 'Le phare, de nuit',
      quandAttend: (talkId, oui) => attendus.push([talkId, oui]),
      notice: texte => notes.push(texte),
    });
  films.suivre({ ecouter: (genre, rappel) => (ecoutes[genre] = rappel) });
  /** Une réponse de Moodix dans le fil, comme app.js la fait. */
  const reponse = () => {
    const article = document.createElement('article'),
      fin = document.createElement('span');
    article.append(fin);
    fil.append(article);
    return { article, placer: bloc => fin.before(bloc) };
  };
  const film = () => fil.querySelector('.film');
  return {
    page, fil, s, films, demandes, reponse, film, ouvertes, notes, gardes, attendus,
    /** Un événement du serveur, sur le fil. */
    evenement: (genre, donnees) => ecoutes[genre](donnees),
    ecrirePlan: (view, rang) => films.plan({ view, talkId: 'c1', tourId: 't1', evenement: { appel: 'a1', bobine: BOBINE, rang, plan: { id: `plan${rang}`, prompt: TEXTES[rang - 1], secondes: DUREES[rang - 1] } } }),
    finir: (view, plus = {}, arrete = false) => films.ecrit({ view, talkId: 'c1', tourId: 't1', arrete, evenement: { appel: 'a1', bobine: BOBINE, total: 2, complet: true, enFile: 0, ...plus } }),
    relire: (view, plus = {}, options) =>
      films.relire({ view, talkId: 'c1', appel: { id: 'a1', function: { name: 'make_film' } }, resultat: { content: JSON.stringify({ ...filmPose('Un film', { projet: 'p1', id: 'b1', nom: BOBINE.name }), ...plus }) }, ...options }),
    /** Rouvert, et vu. */
    async rouvrir(vue, plus) {
      s.vue = vue;
      const view = reponse();
      this.relire(view, plus);
      voir(film());
      await souffle();
      return view;
    },
    /** La demande au bout du fil. */
    attendue: () => demandes.enCours()?.bloc.element ?? null,
  };
}
const textes = (zone, selecteur) => zone.querySelectorAll(selecteur).map(un => un.textContent);
const lignes = film => film.querySelectorAll('.film-plan');
const etats = film => lignes(film).map(ligne => ligne.dataset.etat);
const mots = zone => zone.querySelectorAll('.bouton').map(bouton => bouton.textContent);
/** La ligne grise sous le film : ce qu'il en est, et ce qu'on peut faire. */
const grise = film => film.querySelector('.creation-dite');
const phrase = film => grise(film)?.querySelector('span')?.textContent ?? '';
const image = ligne => ligne.querySelector('img');

/* ---------- il s'écrit */

test('ses plans arrivent un à un ; leur nombre ne se dit qu’au dernier ; puis sa demande, au bout du fil', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue, attendus } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  const bloc = film();
  assert.deepEqual([textes(bloc, '.film-nom'), textes(bloc, '.film-compte'), textes(bloc, '.film-total')], [[BOBINE.name], [''], ['08.00\u00a0S']]);
  const [premiere] = lignes(bloc);
  assert.deepEqual([textes(premiere, '.film-numero'), textes(premiere, '.film-prompt'), textes(premiere, '.duree')], [['1'], [TEXTES[0]], ['08.00\u00a0S']]);
  assert.equal(image(premiere).hidden, true, 'son cadre est vide');
  assert.ok(premiere.classList.contains('arrive'));
  ecrirePlan(view, 2);
  // Le même plan, dit aussi par la vue relue entre-temps : une seule ligne.
  ecrirePlan(view, 2);
  assert.deepEqual([lignes(bloc).length, lignes(bloc)[0] === premiere, textes(bloc, '.film-total')], [2, true, ['14.04\u00a0S']]);
  assert.equal(attendue(), null, 'rien ne se demande pendant qu’il s’écrit');

  s.vue = vueDe(['a-creer', 'a-creer']);
  await finir(view);
  assert.equal(film(), bloc, 'le même élément');
  assert.deepEqual([lignes(bloc)[0] === premiere, textes(bloc, '.film-compte')], [true, ['2 plans']]);
  assert.equal(attendue().querySelector('.demande-titre').textContent, 'Créer les 2 plans');
  assert.deepEqual(attendue().querySelectorAll('.creation-reglage').map(un => un.textContent), ['LTX 2.5', '16:9', '1344 × 768']);
  assert.deepEqual(mots(attendue()), ['Créer', 'Refuser', 'Ouvrir dans le Studio']);
  assert.equal(grise(bloc), null, 'une seule façon de répondre à la fois');
  assert.deepEqual(attendus, [['c1', true]]);
});

test('(22/12) sa fin s’est perdue en route : la réponse finie, ses plans se demandent quand même, une seule fois', async t => {
  const { s, reponse, ecrirePlan, films, film, attendue, attendus, finir } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer', 'a-creer']);
  films.finir(reponse());
  await souffle();
  assert.equal(attendue(), null, 'une autre réponse ne le finit pas');
  films.finir(view);
  await souffle();
  assert.deepEqual([lignes(film()).length, attendue().querySelector('.demande-titre').textContent], [2, 'Créer les 2 plans']);
  await finir(view);
  films.finir(view);
  await souffle();
  assert.deepEqual(attendus.filter(([, oui]) => !oui), []);
});

test('un seul plan : « Créer le plan »', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  assert.deepEqual([textes(film(), '.film-compte'), attendue().querySelector('.demande-titre').textContent], [['1 plan'], 'Créer le plan']);
});

test('« Tout autoriser » : ses plans partent seuls, rien ne se demande ; retenus, la phrase du serveur le dit', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['attend', 'attend']);
  await finir(view, { enFile: 2 });
  assert.deepEqual([attendue(), grise(film()), etats(film())], [null, null, ['attend', 'attend']]);

  s.vue = vueDe(['a-creer', 'a-creer'], { revision: '02' });
  await finir(view, { retenu: 'LTX 2.5 : il n’est pas sur cet ordinateur.' });
  assert.deepEqual(textes(film(), '.message-note'), ['LTX 2.5 : il n’est pas sur cet ordinateur.']);
  assert.ok(attendue(), 'à lancer d’un clic');
});

test('arrêté par vous pendant qu’il s’écrit : ses plans restent, rien ne se demande', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view, { complet: false }, true);
  assert.deepEqual([attendue(), phrase(film()), mots(grise(film()))], [null, '1 plan à créer.', ['Créer', 'Modifier']]);
});

/* ---------- il attend */

test('un réglage : le serveur reçoit son `change` et la révision lue ; le clavier reste dessus', async t => {
  const { s, reponse, ecrirePlan, finir, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer', 'a-creer']);
  await finir(view);
  s.routes.film = () => (s.vue = vueDe(['a-creer', 'a-creer'], { revision: '02', choix: [CHOIX[0], reglage('format', '1:1', '16:9'), reglage('taille', '1024 × 1024')] }));
  const avant = attendue().querySelector('[data-cle="format"]');
  avant.focus();
  avant.click();
  leBouton(attendue().querySelector('.menu-lignes'), '1:1').click();
  await souffle();
  assert.deepEqual(s.partis('film'), [{ projet: 'p1', id: 'b1', revision: '01', change: { format: '1:1' } }]);
  const apres = attendue().querySelector('[data-cle="format"]');
  assert.deepEqual([apres.textContent, document.activeElement === apres], ['1:1', true]);
});

test('la bobine a changé depuis : relue, puis redemandé une fois', async t => {
  const { s, reponse, ecrirePlan, finir, attendue, notes } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  s.routes.film = ({ revision }) => {
    if (revision === '02') return (s.vue = vueDe(['a-creer'], { revision: '03', choix: [reglage('modele', 'Wan 2.2')] }));
    s.vue = vueDe(['a-creer'], { revision: '02' });
    throw refus(409, 'Cette bobine a changé entre-temps : la voici telle qu’elle est maintenant.');
  };
  attendue().querySelector('[data-cle="modele"]').click();
  leBouton(attendue().querySelector('.menu-lignes'), 'Wan 2.2').click();
  await souffle();
  assert.deepEqual(s.partis('film').map(corps => corps.revision), ['01', '02']);
  assert.deepEqual([attendue().querySelector('[data-cle="modele"]').textContent, notes], ['Wan 2.2', []]);

  // Refusé pour de bon : la raison se dit, sans insister.
  s.routes.film = () => {
    throw refus(409, 'Ce plan se crée : il se change une fois fini.');
  };
  attendue().querySelector('[data-cle="modele"]').click();
  s.vue = vueDe(['a-creer'], { revision: '04' });
  await souffle();
  leBouton(attendue().querySelector('.menu-lignes'), 'Wan 2.2')?.click();
  await souffle();
  assert.ok(notes.length <= 1);
});

test('« Refuser » : « Rien n’est lancé », avec « Créer » et « Modifier » ; la demande revient sous le film, puis la ligne', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue, attendus } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer', 'a-creer']);
  await finir(view);
  leBouton(attendue(), 'Refuser').click();
  assert.equal(attendue(), null);
  assert.deepEqual([phrase(film()), mots(grise(film()))], ['Rien n’est lancé. Les plans restent là, à créer quand vous voulez.', ['Créer', 'Modifier']]);
  assert.deepEqual(attendus, [['c1', true], ['c1', false]]);
  assert.equal(s.partis('file/film').length, 0);

  leBouton(film(), 'Modifier').click();
  const rappelee = film().querySelector('.demande');
  assert.equal(attendue(), null, 'elle ne prend pas la file de ce que Moodix demande');
  assert.deepEqual([rappelee.querySelector('.demande-titre').textContent, grise(film())], ['Créer les 2 plans', null]);
  leBouton(rappelee, 'Refuser').click();
  assert.deepEqual([film().querySelector('.demande'), phrase(film())], [null, 'Rien n’est lancé. Les plans restent là, à créer quand vous voulez.']);
});

test('écrire autre chose vaut un refus ; la fin de sa propre réponse, non', async t => {
  const { s, reponse, ecrirePlan, finir, film, attendue, evenement } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  evenement('tour', { id: 't1', conversationId: 'c1', quoi: 'etat', etat: 'fini' });
  evenement('tour', { id: 't2', conversationId: 'ailleurs', quoi: 'etat', etat: 'recu' });
  assert.ok(attendue());
  evenement('tour', { id: 't3', conversationId: 'c1', quoi: 'etat', etat: 'recu' });
  assert.deepEqual([attendue(), phrase(film())], [null, 'Rien n’est lancé. Les plans restent là, à créer quand vous voulez.']);
});

test('« Créer » refusé par le serveur : la demande reste, et dit pourquoi', async t => {
  const { s, reponse, ecrirePlan, finir, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  s.routes['file/film'] = () => {
    throw refus(409, 'LTX 2.5 : il n’est pas sur cet ordinateur.');
  };
  leBouton(attendue(), 'Créer').click();
  await souffle();
  assert.equal(attendue().querySelector('.demande-phrase').textContent, 'LTX 2.5 : il n’est pas sur cet ordinateur.');
  assert.equal(leBouton(attendue(), 'Créer').disabled, false);
});

test('rouvert : « 2 plans à créer. », et « Créer » les lance d’un clic ; coupé en chemin, il le dit', async t => {
  const essai = monter(t),
    { s, film, attendue } = essai;
  await essai.rouvrir(vueDe(['fait', 'a-creer', 'a-creer']), { erreur: 'Le film s’est arrêté en chemin : ce qui était déjà écrit est dans la bobine.' });
  assert.equal(attendue(), null, 'rouvrir ne redemande rien');
  assert.deepEqual([phrase(film()), textes(film(), '.film-compte')], ['2 plans à créer.', ['3 plans']]);
  assert.ok(textes(film(), '.message-note').includes('Le film s’est arrêté en chemin : ce qui était déjà écrit est dans la bobine.'));
  assert.ok(!lignes(film())[0].classList.contains('arrive'), 'rien n’arrive : il était là');
  s.routes['file/film'] = () => ((s.vue = vueDe(['fait', 'attend', 'attend'])), {});
  leBouton(film(), 'Créer').click();
  await souffle();
  assert.deepEqual(s.partis('file/film'), [{ projet: 'p1', id: 'b1', conversationId: 'c1' }]);
  assert.deepEqual([etats(film()), grise(film())], [['fait', 'attend', 'attend'], null]);
});

test('rouvert pendant que le serveur l’écrit encore : ni ligne grise, ni erreur, ses plans continuent d’arriver', async t => {
  const essai = monter(t),
    { s, film, reponse, relire, ecrirePlan, films } = essai,
    view = reponse();
  assert.equal(films.relire({ view, talkId: 'c1', appel: { id: 'a0', function: { name: 'make_film' } }, resultat: { content: '{"status":"cancelled","unanswered":true}' }, vivante: true }), true, 'demandé à l’instant');
  assert.equal(film(), null);
  s.vue = vueDe(['a-creer']);
  relire(view, { erreur: 'Le film s’est arrêté en chemin.' }, { vivante: true });
  voir(film());
  await souffle();
  assert.deepEqual([grise(film()), textes(film(), '.message-note'), textes(film(), '.film-compte')], [null, [], ['']]);
  ecrirePlan(view, 2);
  assert.equal(lignes(film()).length, 2);
});

test('sa conversation se redessine avant la fin de la réponse : il est écrit, sa demande tient et se refuse', async t => {
  const { s, film, reponse, relire, ecrirePlan, finir, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  // Entier, puis coupé en chemin : dans les deux cas, le serveur a dit qu'il n'en écrit plus.
  for (const garde of [{}, { erreur: 'Le film s’est arrêté en chemin.' }]) {
    relire(reponse(), garde, { vivante: true });
    await souffle();
    assert.deepEqual([Boolean(attendue()), textes(film(), '.film-compte')], [true, ['1 plan']]);
  }
  leBouton(attendue(), 'Refuser').click();
  assert.deepEqual([attendue(), phrase(film())], [null, 'Rien n’est lancé. Les plans restent là, à créer quand vous voulez.']);
});

test('sa bobine prend le nom que sa conversation vient de trouver, sans changer de révision', async t => {
  const essai = monter(t),
    { film, evenement, s } = essai;
  await essai.rouvrir(vueDe(['a-creer']));
  s.vue = { ...vueDe(['a-creer']), name: 'Le gardien' };
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '01', name: 'Le gardien' });
  await souffle();
  assert.ok(film().getAttribute('aria-label').includes('Le gardien'));
  assert.ok(film().textContent.includes('Le gardien'));
});

test('sa bobine n’est plus là : il le dit, et sa demande s’en va', async t => {
  const essai = monter(t),
    { film, evenement, s } = essai;
  await essai.rouvrir(vueDe(['a-creer']));
  s.vue = null;
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '02' });
  await souffle();
  assert.deepEqual([phrase(film()), mots(film()), lignes(film()).length], ['Cette bobine n’existe plus.', [], 0]);
  // Revenue de la corbeille : le film revient avec elle.
  s.vue = vueDe(['a-creer'], { revision: '03' });
  voir(film());
  await souffle();
  assert.equal(lignes(film()).length, 1);
});

/* ---------- il se crée */

test('ses plans se créent un à un : le métal et son pourcentage, l’image, un clic qui l’ouvre ; puis il se lit là', async t => {
  const passer = horloge(t),
    essai = monter(t),
    { s, film, evenement, ouvertes } = essai;
  await essai.rouvrir(vueDe(['encours', 'attend'].map((etat, rang) => ({ ...plan(rang + 1, etat), ...(rang ? {} : { travail: 'job1' }) }))));
  const racine = film(),
    [premier, second] = lignes(racine);
  assert.deepEqual([textes(premier, '.pourcentage'), textes(second, '.pourcentage')], [['Chargement'], []]);
  s.travail = { id: 'job1', state: 'generating', phase: 'creation', fraction: 0.48, previewUrl: '/apercu' };
  await passer(600);
  assert.deepEqual([textes(premier, '.pourcentage'), image(premier).src], [['48\u00a0%'], '/apercu']);
  // Un plan fait ou en cours a sa durée fixe ; l'autre se règle encore.
  assert.deepEqual([premier.querySelector('.duree'), Boolean(second.querySelector('.duree'))], [null, true]);

  s.vue = vueDe(['fait', { ...plan(2, 'encours'), travail: 'job2' }], { revision: '02' });
  s.travail = { id: 'job2', state: 'generating', phase: 'chargement' };
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '02' });
  await passer(500);
  assert.deepEqual([premier.querySelector('.vif'), image(premier).src], [null, '/vignette/1']);
  leBouton(premier, 'Voir en grand : plan 1').click();
  await souffle();
  assert.deepEqual(ouvertes, [['r1', 0]]);
  assert.equal(textes(second, '.pourcentage')[0], 'Chargement');

  s.vue = vueDe(['fait', 'fait'], { revision: '03' });
  s.travail = null;
  evenement('creations', { elements: [] });
  await souffle();
  assert.equal(racine.querySelector('.creation'), null, 'le dernier plan se regarde un instant');
  await passer(1000);
  assert.equal(film(), racine, 'le même élément, du début à la fin');
  assert.equal(racine.querySelector('.film-bloc'), null);
  const cadre = racine.querySelector('.creation');
  assert.deepEqual([cadre.getAttribute('aria-label'), textes(cadre, '.creation-nom'), textes(cadre, '.take-player-length')], [`Film : ${BOBINE.name}`, [`${BOBINE.name}2 plans`], ['14.04 S']]);
});

test('un plan d’une image composée en boîtes dit ses mots, jamais ce que le modèle a lu', async t => {
  const boites = { ...plan(1, 'fait'), prompt: JSON.stringify({ bbox_format: 'yxyx', bbox_coord_space: 'abs_centralized', summary: { caption: 'Une affiche de phare' }, items: [] }) };
  for (const [etats, dit] of [
    [[boites, 'a-creer'], film => textes(film, '.film-prompt')[0]],
    [[boites], film => film.querySelector('.film-part').getAttribute('aria-label')],
  ])
    await t.test(`${etats.length} plan(s)`, async t => {
      const essai = monter(t);
      await essai.rouvrir(vueDe(etats));
      assert.match(dit(essai.film()), /^(?:Plan 1 : )?Une affiche de phare$/);
    });
});

test('un plan raté : son signe, pourquoi, « Refaire » ; à une taille plus petite quand le serveur la propose', async t => {
  const essai = monter(t),
    { s, film } = essai;
  await essai.rouvrir(vueDe([{ ...plan(1, 'echec'), file: 'ligne1', erreur: 'Le moteur s’est arrêté.' }, 'attend']));
  const [rate] = lignes(film());
  assert.ok(rate.querySelector('.film-cadre .rate'));
  assert.deepEqual([textes(rate, '.film-raison'), mots(rate)], [['Le moteur s’est arrêté.'], ['Refaire']]);
  leBouton(rate, 'Refaire').click();
  await souffle();
  assert.deepEqual([s.partis('file/relancer'), s.partis('film')], [[{ id: 'ligne1' }], []]);

  s.vue = vueDe([{ ...plan(1, 'echec'), file: 'ligne1', erreur: '', refaire: { mot: '1024 × 576', change: { width: 1024, height: 576 } } }, 'attend'], { revision: '02' });
  s.routes.film = () => s.vue;
  essai.evenement('bobine', { projet: 'p1', id: 'b1', revision: '02' });
  await souffle();
  assert.equal(textes(rate, '.film-raison')[0], 'La création a échoué.');
  leBouton(rate, 'Refaire en 1024 × 576').click();
  await souffle();
  assert.deepEqual([s.partis('film')[0].change, s.partis('file/relancer').length], [{ width: 1024, height: 576 }, 2]);
});

test('« Arrêter » : ceux qui attendent quittent la file, puis celui qui se crée s’arrête', async t => {
  const essai = monter(t),
    { s, film } = essai,
    enCours = { ...plan(1, 'encours'), travail: 'job1', file: 'ligne1' };
  await essai.rouvrir(vueDe([enCours, { ...plan(2, 'attend'), file: 'ligne2' }, { ...plan(3, 'attend'), file: 'ligne3' }]));
  const croix = leBouton(film(), 'Arrêter');
  assert.equal(croix.hidden, false);
  s.routes['file/retirer'] = () => ((s.vue = vueDe([enCours, 'a-creer', 'a-creer'])), {});
  s.routes['tools/cancel'] = () => ((s.vue = vueDe(['a-creer', 'a-creer', 'a-creer'])), {});
  croix.click();
  await souffle();
  assert.deepEqual([s.partis('file/retirer'), s.partis('tools/cancel')], [[{ id: 'ligne2' }, { id: 'ligne3' }], [{ jobId: 'job1' }]]);
  essai.evenement('creations', { elements: [] });
  essai.evenement('bobine', { projet: 'p1', id: 'b1', revision: '02' });
  await souffle();
  assert.deepEqual([croix.hidden, phrase(film())], [true, '3 plans à créer.']);
});

test('aucun de ses plans ne se crée encore : le premier dit ce qu’il attend', async t => {
  const passer = horloge(t),
    essai = monter(t),
    { s, film, evenement } = essai;
  s.travail = { id: 'autre', state: 'generating', conversationId: 'ailleurs', media: 'image' };
  await essai.rouvrir(vueDe(['attend', 'attend']));
  await passer(500);
  assert.deepEqual(textes(film(), '.film-raison'), ['Après l’image de « Le phare, de nuit »', '']);
  s.file = { pause: true, elements: [] };
  evenement('creations', s.file);
  await passer(500);
  assert.equal(textes(film(), '.film-raison')[0], 'La file des créations est en pause.');
});

/* ---------- sa durée, et la bobine qu'il suit */

test('une durée réglée part une fois la main posée, et prend celle que le serveur rend', async t => {
  const passer = horloge(t),
    essai = monter(t),
    { s, film } = essai;
  await essai.rouvrir(vueDe(['a-creer', 'a-creer']));
  s.routes.film = ({ change }) => {
    assert.deepEqual(change, { plan: 'plan1', secondes: 8.5 });
    return (s.vue = vueDe([{ ...plan(1), secondes: 8.375 }, 'a-creer'], { revision: '02' }));
  };
  const curseur = film().querySelector('.duree');
  assert.equal(curseur.getAttribute('aria-label'), 'Durée du plan 1');
  curseur.dire('keydown', { key: 'ArrowRight' });
  curseur.dire('keydown', { key: 'ArrowRight' });
  assert.deepEqual([textes(film(), '.film-total'), s.partis('film').length], [['14.54\u00a0S'], 0]);
  await passer(400);
  assert.equal(s.partis('film').length, 1);
  assert.deepEqual([film().querySelector('.duree') === curseur, curseur.textContent, textes(film(), '.film-total')], [true, '08.38\u00a0S', ['14.42\u00a0S']]);
});

test('d’une touche, une durée change toujours, même si le modèle ne sait pas faire la suivante ; écrite, c’est la plus proche', async t => {
  const passer = horloge(t),
    essai = monter(t),
    { s, film, notes } = essai,
    // Comme LTX : huit images de plus à chaque fois, à 24 par seconde.
    possibles = Array.from({ length: 58 }, (_, rang) => Number(((8 * (rang + 3) + 1) / 24).toFixed(3))),
    curseur = () => film().querySelector('.duree');
  await essai.rouvrir(vueDe([{ secondes: 6.375 }]));
  s.routes.film = ({ change }) => (s.vue = vueDe([{ secondes: plusProche(possibles, change.secondes) }], { revision: s.vue.revision + '0' }));
  for (const [key, rendue] of [['ArrowRight', 6.708], ['ArrowRight', 7.042], ['ArrowLeft', 6.708], ['ArrowLeft', 6.375], ['ArrowLeft', 6.042], ['Home', 1.042], ['ArrowLeft', 1.042], ['ArrowRight', 1.375]]) {
    curseur().dire('keydown', { key });
    await passer(400);
    assert.equal(s.vue.plans[0].secondes, rendue, key);
  }
  // Écrite : une seule demande, même si elle rend la même.
  const parties = s.partis('film').length;
  curseur().dire('keydown', { key: '1' });
  const champ = curseur().querySelector('input');
  champ.value = '1,45';
  champ.dire('keydown', { key: 'Enter' });
  await passer(400);
  assert.deepEqual([s.vue.plans[0].secondes, s.partis('film').length, textes(film(), '.film-plan .duree')], [1.375, parties + 1, ['01.38\u00a0S']]);
  // Refusée : dite une fois, pas redemandée.
  s.routes.film = () => {
    throw refus(400, 'Ce plan ne se règle plus.');
  };
  curseur().dire('keydown', { key: 'ArrowRight' });
  await passer(400);
  assert.deepEqual([notes, textes(film(), '.film-plan .duree')], [['Ce plan ne se règle plus.'], ['01.38\u00a0S']]);
});

test('les durées du geste vont de la plus courte à la plus longue du modèle', () => {
  assert.deepEqual(dureesDuGeste({ min: 1.04, max: 2 }), [1.04, 1.25, 1.5, 1.75, 2]);
  assert.deepEqual(dureesDuGeste({ min: 5, max: 5 }), [5]);
});

test('il suit sa bobine : une lecture à la fois, rien pour ce qu’il a écrit lui-même, et ce qui n’a pas changé ne bouge pas', async t => {
  const essai = monter(t),
    { s, film, evenement } = essai;
  await essai.rouvrir(vueDe(['fait', 'a-creer']));
  const [premier] = lignes(film()),
    peinte = image(premier);
  let lues = s.lectures();
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '01' });
  evenement('bobine', { projet: 'p1', id: 'autre', revision: '09' });
  evenement('creations', { elements: [{ id: 'x', etat: 'attend', bobine: { id: 'autre', plan: 'plan1' } }] });
  await souffle();
  assert.equal(s.lectures(), lues, 'la sienne, ou celle d’un autre : rien à relire');

  s.vue = vueDe(['fait', { ...plan(2), prompt: 'La nuit, sans lune' }], { revision: '04', name: 'Le phare' });
  for (const revision of ['02', '03', '04']) evenement('bobine', { projet: 'p1', id: 'b1', revision });
  await souffle();
  assert.ok(s.lectures() - lues <= 2, 'trois écritures d’affilée, deux lectures au plus');
  assert.deepEqual([textes(film(), '.film-nom'), textes(film(), '.film-prompt')[1]], [['Le phare'], 'La nuit, sans lune']);
  assert.deepEqual([lignes(film())[0] === premier, image(premier) === peinte], [true, true]);

  // Hors de vue, il ne lit rien ; revu, il se relit.
  voir(film(), false);
  lues = s.lectures();
  s.vue = { ...s.vue, revision: '05' };
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '05' });
  await souffle();
  assert.equal(s.lectures(), lues);
  voir(film());
  await souffle();
  assert.equal(s.lectures(), lues + 1);
});

test('une réponse plus vieille que ce qu’on sait n’est pas montrée', async t => {
  const essai = monter(t),
    { s, film, evenement } = essai;
  await essai.rouvrir(vueDe(['a-creer', 'a-creer'], { revision: '02' }));
  let tour = 0;
  s.routes['film?projet=p1&id=b1'] = () => (tour++ ? vueDe(['a-creer', 'a-creer', 'a-creer'], { revision: '03' }) : vueDe(['a-creer'], { revision: '01' }));
  evenement('bobine', { projet: 'p1', id: 'b1', revision: '03' });
  await souffle();
  assert.deepEqual([tour, lignes(film()).length], [2, 3]);
});

test('sa conversation se redessine : le même élément, la même demande', async t => {
  const { s, reponse, ecrirePlan, finir, film, fil, relire, attendue } = monter(t),
    view = reponse();
  ecrirePlan(view, 1);
  s.vue = vueDe(['a-creer']);
  await finir(view);
  const avant = film(),
    demande = attendue();
  fil.replaceChildren();
  relire(reponse());
  assert.deepEqual([film() === avant, attendue() === demande, grise(film())], [true, true, null]);
});

test('les plans créés que le serveur ajoute à la conversation : le film les montre déjà', async t => {
  const essai = monter(t),
    { films } = essai,
    trace = { role: 'user', internal: true, content: 'Bobine · Vidéo : Un phare\n\n(note)' };
  assert.equal(films.aSaPrise('c1', trace), false, 'aucun film ici');
  await essai.rouvrir(vueDe(['fait', 'a-creer']));
  assert.deepEqual(
    [films.aSaPrise('c1', trace), films.aSaPrise('c2', trace), films.aSaPrise('c1', { content: 'Studio · Vidéo : Un phare' }), films.aSaPrise('c1', undefined)],
    [true, false, false, false],
  );
  assert.deepEqual([films.tient('c1', 'b1'), films.tient('c1', 'autre'), films.tient('c1', undefined)], [true, false, false]);
});

/* ---------- la réponse qui l'écrit */

/** Une réponse conduite par le serveur : ce qui part, puis ce que la page fait de chaque événement. */
async function repondre(evenements, plus = {}) {
  let dire = null;
  const dits = [],
    envoyes = [],
    rien = () => {},
    noter = nom => ({ view, ...reste }) => dits.push([nom, reste]),
    ui = { planDuFilm: noter('plan'), filmEcrit: noter('ecrit'), film: noter('film'), shownHere: () => true, citedTakes: { show: rien } },
    toujours = moi => new Proxy(moi, { get: (_, nom) => moi[nom] ?? rien });
  const fini = tourParLeServeur({
    api: async (route, corps) => (envoyes.push([route, corps]), { json: async () => ({ id: 't1' }) }),
    fil: { ecouter: (genre, rappel) => (genre === 'tour' && (dire = rappel), rien) },
    ui: toujours(ui),
    signal: new AbortController().signal,
    talkId: 'c1',
    view: { trace: toujours({}), body: { replaceChildren: rien }, note: {}, article: {} },
    history: [],
    content: 'Un film',
    loading: toujours({}),
    started: 0,
    poser: rien,
    ...plus,
  });
  await souffle();
  for (const evenement of [...evenements, { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } }]) {
    dire({ id: 't1', conversationId: 'c1', ...evenement });
    await souffle();
  }
  await fini;
  return { envoye: envoyes[0], dits };
}

test('un message du Chat demande son film là, un message du Studio sur sa bobine ; chaque plan va au film dès qu’il est dit', async t => {
  poserPage(t);
  const plan1 = { quoi: 'film-plan', appel: 'a1', bobine: BOBINE, rang: 1, plan: { id: 'plan1', prompt: TEXTES[0], secondes: 8 } },
    fin = { quoi: 'film-ecrit', appel: 'a1', bobine: BOBINE, total: 1, complet: true, enFile: 0 },
    duChat = await repondre([plan1, fin]);
  assert.deepEqual([duChat.envoye[0], duChat.envoye[1].film, 'inStudio' in duChat.envoye[1]], ['tours', true, false]);
  const deLaPage = { id: 't1', conversationId: 'c1' };
  assert.deepEqual(duChat.dits, [
    ['plan', { talkId: 'c1', tourId: 't1', evenement: { ...deLaPage, ...plan1 } }],
    ['ecrit', { talkId: 'c1', tourId: 't1', evenement: { ...deLaPage, ...fin }, arrete: false }],
  ]);
  const demande = { kind: 'film', request: 'Un film' },
    garde = { role: 'tool', tool_call_id: 'a1', content: '{}' },
    duStudio = await repondre([{ quoi: 'film', demande, garde }], { fromStudio: true });
  assert.deepEqual(['film' in duStudio.envoye[1], duStudio.envoye[1].inStudio], [false, true]);
  assert.deepEqual(duStudio.dits, [['film', { talkId: 'c1', tourId: 't1', demande, garde }]]);
});

/* ---------- le Studio */

test('demandé du petit chat du Studio : « Écrit les plans », avec « Arrêter » ; puis le même bloc, gardé dans la conversation', async t => {
  let dire = null,
    rendre = null;
  const arrets = [],
    boule = [],
    bobine = { arrange: (demande, { onStatus }) => ((dire = onStatus), new Promise(suite => (rendre = suite))), stopArranging: () => arrets.push(1) },
    { s, films, reponse, film, attendue, gardes } = monter(t, { studio: { bobine: () => bobine, amener: async () => true, travaille: () => boule.push(Boolean(rendre)), projet: () => 'p1' } });
  films.poser({ view: reponse(), talkId: 'c1', tourId: 't1', demande: { request: 'Ajoute la fin' }, garde: { tool_call_id: 'a1' } });
  await souffle();
  assert.deepEqual([textes(film(), '.film-ecriture'), mots(film())], [['Écrit les plansArrêter'], ['Arrêter']]);
  assert.deepEqual(boule, [true], 'la boule le dit, une fois le Studio au travail');
  dire('loading');
  assert.match(textes(film(), '.film-ecriture')[0], /^Le modèle se charge…/);
  leBouton(film(), 'Arrêter').click();
  assert.equal(arrets.length, 1);
  s.vue = vueDe(['fait', 'a-creer']);
  rendre({ count: 1, filled: 0, say: '', notes: ['La prise 12 n’existe pas.'], bobine: { id: 'b1', name: BOBINE.name } });
  await souffle();
  assert.deepEqual([film().querySelector('.film-ecriture'), etats(film()), textes(film(), '.message-note')], [null, ['fait', 'a-creer'], ['La prise 12 n’existe pas.']]);
  assert.equal(attendue().querySelector('.demande-titre').textContent, 'Créer le plan');
  assert.deepEqual(gardes, [['c1', 'a1', filmPose('Ajoute la fin', { projet: 'p1', id: 'b1', nom: BOBINE.name })]]);
});

test('ce qui n’a pas pu se poser le dit, et se redemande d’un clic', async t => {
  const essais = [{ problem: 'Moodix AI n’a rien répondu.' }, { count: 0, filled: 0, say: 'Je ne trouve pas la prise 42. Dites-m’en plus.' }, { stopped: true }],
    { films, reponse, film, gardes } = monter(t, { studio: { bobine: () => ({ arrange: async () => essais.shift() }), amener: async () => true, projet: () => 'p1' } });
  films.poser({ view: reponse(), talkId: 'c1', tourId: 't1', demande: { request: 'Ajoute la fin' }, garde: { tool_call_id: 'a1' } });
  await souffle();
  for (const dit of ['Moodix AI n’a rien répondu.', 'Je ne trouve pas la prise 42.', 'Les plans de ce film ne sont pas écrits.']) {
    assert.deepEqual([phrase(film()), mots(film())], [dit, ['Écrire les plans']]);
    leBouton(film(), 'Écrire les plans').click();
    essais.push({ stopped: true });
    await souffle();
  }
  assert.deepEqual(gardes, []);
});

test('un film d’avant, jamais posé : « Écrire les plans » lui fait sa bobine, au nom de sa conversation', async t => {
  const faits = [],
    bobine = { filmWait: () => ({ kind: '', said: '' }), film: async demande => (faits.push(demande), { project: 'p1', id: 'b1', name: 'Le phare, de nuit' }), filmAgain: demande => faits.push(demande) },
    { s, films, reponse, film, gardes, notes } = monter(t, { studio: { bobine: () => bobine, montrer: () => faits.push('studio'), empeche: () => '', projet: () => 'p1' } }),
    view = reponse();
  assert.equal(films.relire({ view, talkId: 'c1', appel: { id: 'a1' }, resultat: { content: JSON.stringify({ status: 'film_proposed', request: 'Un film' }) } }), true);
  assert.equal(phrase(film()), 'Les plans de ce film ne sont pas écrits.');
  s.vue = vueDe([]);
  leBouton(film(), 'Écrire les plans').click();
  await souffle();
  assert.deepEqual(faits, [{ request: 'Un film', name: 'Le phare, de nuit' }, 'studio']);
  assert.equal(gardes[0][2].status, 'film_sent');
  // Restée vide (le Studio quitté trop tôt) : la même demande repart, dans la même bobine.
  leBouton(film(), 'Écrire les plans').click();
  await souffle();
  assert.deepEqual(faits.slice(2), [{ id: 'b1', request: 'Un film' }, 'studio']);
  s.vue = vueDe(['a-creer', 'a-creer'], { revision: '02' });
  voir(film());
  await souffle();
  assert.deepEqual([lignes(film()).length, notes], [2, []]);
});

test('ce que la conversation garde d’un film, et rien d’autre', () => {
  assert.deepEqual(filmGarde('{"status":"film_proposed","request":"Un film"}'), { demande: 'Un film', bobine: null, erreur: '' });
  assert.deepEqual(filmGarde(filmPose('Un film', { projet: 'p1', id: 'b1', nom: 'Le phare' })), { demande: 'Un film', bobine: { projet: 'p1', id: 'b1', nom: 'Le phare' }, erreur: '' });
  for (const autre of [undefined, 'pas du JSON', '{"status":"success","run_id":"r1"}', '{"status":"film_sent"}', 'null']) assert.equal(filmGarde(autre), null);
});

/* ---------- il se lit */

test('rouvert fini : il se lit tout de suite, à son format, avec la bande de ses plans et ses gestes', async t => {
  const essai = monter(t),
    { s, film, ouvertes } = essai;
  await essai.rouvrir(vueDe(['fait', 'fait']));
  assert.equal(film().querySelector('.film-bloc'), null, 'sans passer par ses plans');
  const parts = film().querySelectorAll('.film-part');
  assert.deepEqual(parts.map(part => [part.getAttribute('aria-label'), part.style.cssText, image(part).src]), [
    [`Plan 1 : ${TEXTES[0]}`, 'flex-grow: 8', '/vignette/1'],
    [`Plan 2 : ${TEXTES[1]}`, 'flex-grow: 6.04', '/vignette/2'],
  ]);
  parts[1].click();
  await souffle();
  leBouton(film(), 'Ouvrir dans le Studio').click();
  assert.deepEqual(ouvertes, [['r2', 0], ['studio', 'b1']]);
  assert.equal(s.envoyes.some(([route]) => route.startsWith('montages/')), false, 'rien n’est lu avant ▶');
});

test('« Exporter le film » : pendant, il ne se redemande pas ; ensuite, sa prise s’ouvre d’un clic ; raté, il dit pourquoi', async t => {
  const essai = monter(t),
    { s, film, ouvertes } = essai;
  await essai.rouvrir(vueDe(['fait']));
  let rendre;
  s.routes['montages/export'] = () => new Promise(suite => (rendre = suite));
  const exporter = leBouton(film(), 'Exporter le film');
  exporter.click();
  await souffle();
  assert.deepEqual([exporter.getAttribute('aria-disabled'), phrase(film())], ['true', 'Export du film…']);
  rendre({ id: 'r9', outputs: [{ take: 14 }] });
  await souffle();
  assert.deepEqual(s.partis('montages/export'), [{ project: 'p1', id: 'b1', conversation: 'c1' }]);
  assert.deepEqual([exporter.getAttribute('aria-disabled'), phrase(film())], [null, 'Film exporté : prise 14.']);
  leBouton(film(), 'Voir').click();
  await souffle();
  assert.deepEqual(ouvertes, [['r9', 0]]);
  s.routes['montages/export'] = () => {
    throw refus(503, 'FFmpeg manque pour écrire ce film.');
  };
  exporter.click();
  await souffle();
  assert.deepEqual([phrase(film()), mots(grise(film()))], ['FFmpeg manque pour écrire ce film.', []]);
});
