/** Les créations du Chat (public/chat/creations/) : leur cadre, leur demande, leur prise, et ce qu'on en relit. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

// Ce qui vient à l'écran (vue.mjs) prend son observateur au chargement : le nôtre est posé avant, et dit ce qu'on voit.
const regardes = new Map();
globalThis.IntersectionObserver = class {
  constructor(change) {
    this.change = change;
  }
  observe(element) {
    regardes.set(element, this.change);
  }
};
const { creationsDuChat } = await import('../public/chat/creations/creations.mjs');
const { ajouter, placeVide } = await import('../public/chat/creations/cadres.mjs');
const { titreDe } = await import('../public/chat/creations/demande.mjs');
const { gestesDesPrises, raisonDe } = await import('../public/chat/creations/gestes.mjs');
const { finDite, serieDite } = await import('../public/chat/creations/mots.mjs');
const { formeDe, prisesDuFil } = await import('../public/chat/creations/prise.mjs');
const { ceQuiLesDistingue } = await import('../public/chat/creations/serie.mjs');
const { fileDesDemandes } = await import('../public/chat/demandes/file.mjs');
const { DELETED, MADE_HELD, UNRELEASED, heldCause, madeHeld } = await import('../public/creation-mots.mjs');

/** Laisse finir tout ce qui n'attend pas l'heure. */
const souffle = async () => {
  for (let tour = 0; tour < 30; tour++) await new Promise(setImmediate);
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
const voir = (zone, vu = true) => {
  for (const element of [zone, ...zone.tous()]) regardes.get(element)?.([{ target: element, isIntersecting: vu }]);
};

const appel = (id = 'appel1', args = { prompt: 'Un phare' }, name = 'create_image') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const demande = (plus = {}) => ({ requestId: 'r1', approvalToken: 'j1', autoAllow: false, call: appel(), cadre: { media: 'image', largeur: 1344, hauteur: 768 }, ...plus });
const payante = (plus = {}) => demande({ cloud: { agreement: 'a1', priceLabel: '0,42 $', accountName: 'OpenRouter' }, ...plus });
const prise = (id, numero, plus = {}) => ({
  id,
  conversationId: 'c1',
  workflowName: 'Krea 2',
  prompt: 'Un phare',
  parameters: { width: 1344, height: 768 },
  outputs: [{ take: numero, originalUrl: `/media/${id}`, thumbUrl: `/vignette/${id}` }],
  ...plus,
});
/** Ce que `tools/job` dit d'une création. */
const travail = (plus = {}) => ({ id: 'job1', callId: 'appel1', state: 'done', record: prise('p1', 1), ...plus });
const enCours = (plus = {}) => travail({ state: 'generating', phase: 'creation', fraction: 0.42, record: null, ...plus });
const resultat = (un, contenu, plus = {}) => ({ role: 'tool', tool_call_id: un.id, content: JSON.stringify(contenu), ...plus });

/** Un faux serveur : ce qu'il répond, tout ce qui lui est demandé, et les demandes que la page a lâchées. */
function serveur() {
  const dit = { travail: null, file: [], prises: [], routes: {}, envoyes: [], lachees: [] };
  dit.api = async (adresse, corps, { signal } = {}) => {
    dit.envoyes.push([adresse, corps]);
    const lachee = new Promise((_, rejeter) =>
      signal?.addEventListener('abort', () => {
        dit.lachees.push(adresse);
        rejeter(signal.reason);
      }),
    );
    lachee.catch(() => {});
    let reponse;
    if (Object.hasOwn(dit.routes, adresse)) reponse = await Promise.race([dit.routes[adresse](corps), lachee]);
    else if (adresse === 'tools/job') reponse = dit.travail;
    else if (adresse === 'file') reponse = corps ? {} : { elements: dit.file };
    else if (adresse === 'tools/actions' || adresse === 'tools/cancel' || adresse === 'file/retirer') reponse = {};
    else if (/^gallery\/[^/]+\?images=0$/.test(adresse)) reponse = { runs: dit.prises };
    else throw new Error('Route inattendue : ' + adresse);
    return { json: async () => reponse };
  };
  /** Ce qui est parti à cette adresse. */
  dit.partis = adresse => dit.envoyes.filter(([route, corps]) => route === adresse && corps !== undefined).map(([, corps]) => corps);
  dit.lus = adresse => dit.envoyes.filter(([route]) => route === adresse).length;
  return dit;
}

/** Le fil d'une conversation, la file de ce qui vous attend, les créations branchées sur leurs vraies prises. */
function monter(t, options = {}) {
  const page = poserPage(t),
    fil = document.createElement('div'),
    racine = document.createElement('div'),
    s = serveur(),
    ouvertes = [],
    notes = [],
    evenements = [];
  page.corps.append(fil, racine);
  const demandes = fileDesDemandes({ racine }),
    poserLaPrise = prisesDuFil({
      api: s.api,
      ouvrir: (record, index) => ouvertes.push([record.id, index]),
      poserLesGestes: gestesDesPrises({ api: s.api, agir() {}, versStudio() {} }),
    }),
    creations = creationsDuChat({
      api: s.api,
      demandes,
      poserLaPrise,
      projetDe: () => 'p1',
      notice: texte => notes.push(texte),
      quandAvance: evenement => evenements.push(evenement),
      ...options,
    });
  const reponse = () => {
    const message = document.createElement('div'),
      place = placeVide();
    message.append(place);
    fil.append(message);
    return { generations: place, message };
  };
  return {
    page,
    fil,
    s,
    demandes,
    creations,
    reponse,
    poserLaPrise,
    ouvertes,
    notes,
    evenements,
    /** La demande au bout du fil. */
    attendue: () => demandes.enCours()?.bloc.element ?? null,
    /** La réponse du tour `t1` à une création, comme tours.mjs l'appelle. */
    tour: (view, request, plus = {}) => creations.duTour({ view, request, tourId: 't1', talkId: 'c1', signal: new AbortController().signal, ...plus }),
    relire: (view, un, res) => creations.relire({ view, talkId: 'c1', appel: un, resultat: res }),
  };
}

const cadres = view => [...view.generations.children];
const etats = view => cadres(view).map(cadre => cadre.getAttribute('data-etat'));
const motDe = cadre => cadre.querySelector('.creation-mot').textContent;
const boutons = zone => zone.querySelectorAll('button').map(bouton => bouton.getAttribute('aria-label') ?? bouton.textContent);
const motsDesBoutons = zone => zone.querySelectorAll('.bouton').map(bouton => bouton.textContent);
/** La ligne grise sous les cadres : ce qui est arrivé, et ce qu'on peut faire. */
const ligne = view => view.message.querySelector('.message-note');
const phrase = view => ligne(view)?.querySelector('span')?.textContent ?? ligne(view)?.textContent ?? '';
const echec = cadre => cadre.querySelector('.creation-echec p')?.textContent ?? '';

test('du début à la fin, le même cadre : proposé à sa forme, sous le métal, puis sa prise', async t => {
  const passer = horloge(t),
    { s, reponse, tour, attendue, evenements, ouvertes } = monter(t),
    view = reponse(),
    request = demande();
  s.routes['tours/t1/reponse'] = () => enCours({ phase: 'chargement', fraction: 0 });
  const fin = tour(view, request);

  // Proposé : sa forme est là avant toute réponse.
  const [cadre] = cadres(view);
  assert.deepEqual([etats(view), cadre.dataset.media, motDe(cadre)], [['vide'], 'image', '1344\u00a0×\u00a0768']);
  assert.equal(attendue().querySelector('.demande-titre').textContent, 'Créer une image');

  s.travail = enCours({ phase: 'chargement', fraction: 0 });
  leBouton(attendue(), 'Créer').click();
  await passer();
  assert.deepEqual(s.partis('tours/t1/reponse'), [{ requestId: 'r1', decision: 'execute', permission: 'once', approvalToken: 'j1' }]);
  assert.equal(attendue(), null, 'répondue, la demande s’en va');
  assert.deepEqual([etats(view), motDe(cadre)], [['encours'], '']);
  const compte = () => cadre.querySelector('.pourcentage').textContent;
  assert.equal(compte(), 'Chargement', 'tant qu’elle se charge, elle ne compte pas');
  s.travail = enCours({ fraction: 0.43, elapsed: 12 });
  await passer(600);
  assert.equal(compte(), '43\u00a0%');
  // Son temps va avec, tel que le serveur le compte.
  assert.equal(evenements.at(-1).time, 12);
  s.travail = travail();
  await passer(600);
  assert.equal((await fin).record.id, 'p1');

  assert.equal(view.generations.children[0], cadre, 'le même élément');
  assert.deepEqual(etats(view), ['faite']);
  assert.equal(cadre.getAttribute('aria-label'), 'Prise 1 · Image');
  assert.equal(cadre.querySelector('.creation-nom').textContent, 'Prise 1Krea 2');
  assert.equal(cadre.querySelector('img').src, '/vignette/p1');
  assert.equal(cadre.querySelector('.creation-gestes').hidden, false);
  assert.deepEqual(boutons(cadre.querySelector('.creation-gestes')), ['Modifier', 'Changer d’angle', 'Upscale', 'Animer', 'En objet 3D', 'Ouvrir dans le Studio']);
  leBouton(cadre, 'Voir en grand : Prise 1').click();
  assert.deepEqual(ouvertes, [['p1', 0]]);
  // La miniature du Studio est tenue au courant, d'un bout à l'autre.
  assert.deepEqual(
    evenements.map(un => un.type),
    ['start', 'progress', 'progress', 'done'],
  );
  assert.ok(evenements.every(un => un.conversationId === 'c1' && un.request === request));
});

test('un réglage changé : le serveur reçoit son `change`, le clavier reste dessus, et « Créer » envoie ce que la dernière réponse dit', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse();
  const reglage = (mot, autre) => [{ cle: 'taille', mot, liste: [{ mot, choisi: true }, autre] }];
  s.routes['tools/revise'] = () => ({
    requestId: 'r2',
    approvalToken: 'j2',
    cadre: { media: 'image', largeur: 1024, hauteur: 1024 },
    cloud: { agreement: 'a2', priceLabel: '0,30 $', accountName: 'OpenRouter' },
    choix: reglage('1024 × 1024', { mot: '1344 × 768', change: { width: 1344, height: 768 } }),
  });
  s.routes['tours/t1/reponse'] = () => travail();
  const fin = tour(view, payante({ choix: reglage('1344 × 768', { mot: '1024 × 1024', change: { width: 1024, height: 1024 } }) }));
  const [cadre] = cadres(view);

  const avant = attendue().querySelector('[data-cle="taille"]');
  assert.equal(avant.getAttribute('aria-label'), 'Taille : 1344 × 768');
  avant.focus();
  avant.click();
  leBouton(attendue().querySelector('.menu-lignes'), '1024 × 1024').click();
  await souffle();
  assert.deepEqual(s.partis('tools/revise'), [{ requestId: 'r1', approvalToken: 'j1', edits: { width: 1024, height: 1024 } }]);
  const apres = attendue().querySelector('[data-cle="taille"]');
  assert.equal(apres.textContent, '1024 × 1024');
  assert.equal(document.activeElement, apres, 'le clavier reste sur le réglage qu’on vient de changer');
  // Le cadre prend la nouvelle forme, sans être remplacé.
  assert.deepEqual([cadres(view), motDe(cadre)], [[cadre], '1024\u00a0×\u00a01024']);

  leBouton(attendue(), 'Créer · 0,30 $').click();
  await fin;
  assert.deepEqual(s.partis('tours/t1/reponse'), [{ requestId: 'r2', decision: 'execute', permission: 'once', approvalToken: 'j2', cloudAgreement: 'a2' }]);
});

/** « Nombre » : « × 1 » ou « × 3 », comme le serveur le propose (choix.rs). */
const nombre = choisi => [{ cle: 'nombre', mot: `× ${choisi}`, liste: [1, 3].map(n => ({ mot: `× ${n}`, choisi: n === choisi, change: { nombre: n } })) }];
async function choisirLeNombre(attendue, n) {
  const bouton = attendue().querySelector('[data-cle="nombre"]');
  bouton.focus();
  bouton.click();
  leBouton(attendue().querySelector('.menu-lignes'), `× ${n}`).click();
  await souffle();
}

test('« × 3 » : trois cadres, et la demande le dit', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    stop = new AbortController();
  s.routes['tools/revise'] = () => ({ requestId: 'r2', approvalToken: 'j2', series: { id: 'S', index: 1, total: 3 }, choix: nombre(3) });
  const fin = tour(view, demande({ choix: nombre(1) }), { quitter: stop.signal });
  await choisirLeNombre(attendue, 3);
  assert.deepEqual(s.partis('tools/revise')[0].edits, { nombre: 3 });
  assert.deepEqual(etats(view), ['vide', 'vide', 'vide']);
  assert.equal(attendue().querySelector('.demande-titre').textContent, 'Créer 3 images');
  assert.ok(leBouton(attendue(), 'Créer les 3'));
  stop.abort();
  await fin;
});

test('« × 1 » après « × 3 » : un seul cadre de nouveau', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    stop = new AbortController();
  // Une fois : le serveur ne dit plus de série (proposition.rs, `vue` ; execution.rs, `repeter`).
  s.routes['tools/revise'] = () => ({ requestId: 'r2', approvalToken: 'j2', choix: nombre(1) });
  const fin = tour(view, demande({ series: { id: 'S', index: 1, total: 3 }, choix: nombre(3) }), { quitter: stop.signal });
  assert.equal(cadres(view).length, 3);
  await choisirLeNombre(attendue, 1);
  const montres = [cadres(view).length, attendue().querySelector('.demande-titre').textContent];
  stop.abort();
  await fin;
  assert.deepEqual(montres, [1, 'Créer une image']);
});

test('« Tout autoriser » : aucune demande, rien n’est envoyé au tour, la création est suivie par son appel', async t => {
  const { s, reponse, tour, attendue, creations } = monter(t),
    view = reponse();
  s.travail = travail();
  const fin = await tour(view, demande({ autoAllow: true }));
  assert.equal(attendue(), null);
  assert.equal(fin.record.id, 'p1');
  assert.deepEqual(s.partis('tours/t1/reponse'), []);
  assert.deepEqual(etats(view), ['faite']);
  assert.equal(creations.suit('appel1'), true);
});

test('« Tout autoriser », mais un réglage a changé entre-temps : le serveur la redemande, sa demande paraît', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse();
  s.routes['tours/t1'] = () => ({ attente: { requestId: 'r1', autoAllow: false } });
  s.routes['tours/t1/reponse'] = () => travail();
  const fin = tour(view, demande({ autoAllow: true }));
  const [cadre] = cadres(view);
  await souffle();
  assert.equal(attendue().querySelector('.demande-phrase').textContent, 'Un réglage a changé depuis : vérifiez avant de créer.');
  assert.deepEqual([cadres(view), etats(view)], [[cadre], ['vide']]);
  leBouton(attendue(), 'Créer').click();
  assert.equal((await fin).record.id, 'p1');
  assert.equal(s.partis('tours/t1/reponse')[0].permission, 'once');
  assert.deepEqual(cadres(view), [cadre]);
});

test('(0.6.554) retenue par le serveur au moment de partir : sa demande revient, rien n’est perdu', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse();
  let essais = 0;
  s.routes['tours/t1/reponse'] = () => {
    if (essais++) return travail();
    throw Object.assign(new Error('Un réglage a changé.'), { held: true });
  };
  const fin = tour(view, demande());
  const [cadre] = cadres(view);
  leBouton(attendue(), 'Créer').click();
  await souffle();
  assert.match(attendue().querySelector('.demande-phrase').textContent, /^Un réglage a changé depuis/);
  assert.deepEqual([cadres(view), etats(view), ligne(view)], [[cadre], ['vide'], null]);
  leBouton(attendue(), 'Créer').click();
  assert.equal((await fin).record.id, 'p1');
});

test('payante : « Créer · 0,42 $ », son accord de prix part avec, et « Lancer directement » est grisé avec sa raison', async t => {
  let seules = 0;
  const { s, reponse, tour, attendue } = monter(t, { lancerSeul: async () => void seules++ }),
    view = reponse();
  s.routes['tours/t1/reponse'] = () => travail();
  const fin = tour(view, payante());
  assert.equal(attendue().querySelector('.demande-titre').textContent, 'Créer une image pour 0,42 $');
  assert.match(attendue().querySelector('.demande-phrase').textContent, /Débité sur votre compte OpenRouter\./);
  assert.deepEqual(motsDesBoutons(attendue()), ['Créer · 0,42 $', 'Refuser', 'Lancer directement']);
  const direct = leBouton(attendue(), 'Lancer directement');
  assert.deepEqual([direct.getAttribute('aria-disabled'), direct.dataset.tip], ['true', 'Une création payante se demande toujours.']);
  direct.click();
  await souffle();
  assert.deepEqual([seules, s.partis('tours/t1/reponse')], [0, []]);
  leBouton(attendue(), 'Créer · 0,42 $').click();
  await fin;
  assert.deepEqual(s.partis('tours/t1/reponse'), [{ requestId: 'r1', decision: 'execute', permission: 'once', approvalToken: 'j1', cloudAgreement: 'a1' }]);
});

test('« Lancer directement » : les prochaines partiront sans demander, et celle-ci part', async t => {
  let seules = 0;
  const { s, reponse, tour, attendue } = monter(t, { lancerSeul: async () => void seules++ }),
    view = reponse();
  s.routes['tours/t1/reponse'] = () => travail();
  const fin = tour(view, demande());
  leBouton(attendue(), 'Lancer directement').click();
  assert.equal((await fin).record.id, 'p1');
  assert.equal(seules, 1);
});

test('refusée : le cadre part, « Image refusée. » avec « Modifier », qui rappelle la même demande ; refusée encore, la ligne revient', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse();
  s.routes['tours/t1/reponse'] = () => ({});
  const fin = tour(view, demande());
  leBouton(attendue(), 'Refuser').click();
  assert.deepEqual(await fin, { denied: true });
  assert.deepEqual(s.partis('tours/t1/reponse'), [{ requestId: 'r1', decision: 'cancel' }]);
  assert.deepEqual([cadres(view), phrase(view), motsDesBoutons(ligne(view))], [[], 'Image refusée.', ['Modifier']]);

  const avant = ligne(view);
  s.routes['tools/again'] = () => demande({ requestId: 'r2', approvalToken: 'j2', call: appel('appel2') });
  leBouton(avant, 'Modifier').click();
  await souffle();
  assert.deepEqual(s.partis('tools/again'), [{ conversationId: 'c1', callId: 'appel1', remplace: true }]);
  // Sa demande est sous son nouveau cadre, à la place de la ligne.
  assert.equal(ligne(view), null);
  const bloc = view.message.querySelector('.demande');
  assert.ok(bloc);
  assert.equal(view.message.querySelectorAll('.creation').length, 1);
  leBouton(bloc, 'Refuser').click();
  await souffle();
  assert.deepEqual(s.partis('tools/cancel'), [{ requestId: 'r2' }]);
  assert.equal(ligne(view), avant, 'la ligne revient, comme elle était');
  assert.deepEqual([view.message.querySelector('.demande'), view.message.querySelectorAll('.creation').length], [null, 0]);
});

test('arrêtée en route : « Image arrêtée à 42 %. », avec « Refaire » et « Modifier »', async t => {
  const { s, reponse, tour, attendue, evenements, notes } = monter(t),
    view = reponse(),
    arret = new AbortController();
  s.travail = enCours();
  s.routes['tours/t1/reponse'] = () => enCours();
  const fin = tour(view, demande(), { signal: arret.signal });
  leBouton(attendue(), 'Créer').click();
  await souffle();
  arret.abort();
  assert.deepEqual(await fin, { stopped: true });
  assert.deepEqual([cadres(view), phrase(view), motsDesBoutons(ligne(view))], [[], 'Image arrêtée à 42\u00a0%.', ['Refaire', 'Modifier']]);
  assert.equal(view.arretDit, true);
  assert.equal(evenements.at(-1).type, 'stopped');

  // Ce que le serveur refuse se dit ; la ligne reste, ses boutons de nouveau libres.
  s.routes['tools/again'] = () => {
    throw new Error('Attendez la fin de la réponse en cours.');
  };
  leBouton(ligne(view), 'Refaire').click();
  await souffle();
  assert.deepEqual(s.partis('tools/again'), [{ conversationId: 'c1', callId: 'appel1', remplace: true }]);
  assert.deepEqual(notes, ['Attendez la fin de la réponse en cours.']);
  assert.equal(phrase(view), 'Image arrêtée à 42\u00a0%.');
  assert.ok(ligne(view).querySelectorAll('button').every(bouton => !bouton.disabled));
});

test('(22/12) arrêtée : la part dite est celle de la création, pas celle de la carte rendue ni du chat relancé', async t => {
  const avance = horloge(t),
    { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    arret = new AbortController();
  s.travail = enCours();
  s.routes['tours/t1/reponse'] = () => enCours();
  const fin = tour(view, demande(), { signal: arret.signal });
  leBouton(attendue(), 'Créer').click();
  await avance();
  s.travail = enCours({ state: 'restarting', phase: 'fin', fraction: 0.97 });
  await avance(1000);
  await avance(1000);
  arret.abort();
  assert.deepEqual(await fin, { stopped: true });
  assert.equal(phrase(view), 'Image arrêtée à 42\u00a0%.');
});

/** Une création qui échoue avec `erreur`, et la proposition plus petite du serveur quand il en a une. */
async function ratee(t, erreur, refaire = null) {
  const monte = monter(t),
    view = monte.reponse();
  monte.s.travail = travail({ state: 'error', error: erreur, record: null, refaire });
  const fin = await monte.tour(view, demande({ autoAllow: true }));
  return { ...monte, view, fin, cadre: cadres(view)[0] };
}

test('ratée : pourquoi, dans son cadre, sans les mots du moteur quand la carte est restée prise', async t => {
  const { view, cadre, fin, s } = await ratee(t, `Mémoire vidéo épuisée. ${UNRELEASED} : GPU cleanup incomplete`);
  assert.equal(fin.failed, true);
  assert.deepEqual([etats(view), echec(cadre)], [['ratee'], 'Mémoire vidéo épuisée.']);
  assert.equal(cadre.getAttribute('aria-label'), 'Création ratée. Mémoire vidéo épuisée.');
  assert.deepEqual(motsDesBoutons(cadre), ['Refaire', 'Modifier']);

  s.routes['tools/again'] = () => demande({ requestId: 'r2', call: appel('appel2') });
  s.travail = travail({ callId: 'appel2' });
  leBouton(cadre, 'Refaire').click();
  await souffle();
  assert.deepEqual(s.partis('tools/again'), [{ conversationId: 'c1', callId: 'appel1', remplace: true }]);
  assert.deepEqual(etats(view), ['faite'], 'la nouvelle prend la place de la ratée');
  assert.equal(view.message.querySelector('.demande'), null, 'refaite telle quelle, elle ne redemande pas');
});

test('ratée avec une taille plus petite : « Refaire en 1344 × 768 » envoie le changement proposé', async t => {
  const change = { width: 1344, height: 768 },
    { view, cadre, s } = await ratee(t, 'Mémoire vidéo épuisée.', { mot: '1344 × 768', change });
  assert.deepEqual(motsDesBoutons(cadre), ['Refaire en 1344 × 768', 'Modifier']);
  s.routes['tools/again'] = () => demande({ requestId: 'r2', remplace: 'appel1' });
  s.travail = travail();
  leBouton(cadre, 'Refaire en 1344 × 768').click();
  await souffle();
  assert.deepEqual(s.partis('tools/again'), [{ conversationId: 'c1', callId: 'appel1', remplace: true, edit: change }]);
  // Elle passe par la file du serveur, comme toute création lancée d'un bouton ; reprise, elle garde sa place dans la
  // conversation : pas de `trace`, qui l'y ajouterait.
  assert.deepEqual(s.partis('file'), [{ requestId: 'r2', approvalToken: 'j1', conversationId: 'c1', project: 'p1' }]);
  assert.deepEqual(etats(view), ['faite']);
});

test('une prise faite dont seule la carte est restée prise n’est pas un échec ; une autre erreur après elle se dit sous elle', async t => {
  const { s, reponse, tour } = monter(t),
    faite = async erreur => {
      const view = reponse();
      s.travail = travail({ state: 'error', error: erreur });
      const fin = await tour(view, demande({ autoAllow: true }));
      return { view, fin };
    };
  const gardee = await faite(`${UNRELEASED} : GPU cleanup incomplete: 0.008 GiB still allocated`);
  assert.deepEqual([etats(gardee.view), gardee.fin.record.id, ligne(gardee.view)], [['faite'], 'p1', null]);
  const perdue = await faite('Model restart failed');
  assert.deepEqual([etats(perdue.view), phrase(perdue.view)], [['faite'], 'Model restart failed']);
});

test('(0.6.747) une création payante facturée plus que prévu le dit', async t => {
  const { s, reponse, tour } = monter(t),
    view = reponse();
  s.travail = travail({ record: prise('p1', 1, { parameters: { width: 1344, height: 768, cloud: { accountName: 'OpenRouter', price: 0.37, cost: 0.5, over: true } } }) });
  await tour(view, demande({ autoAllow: true }));
  assert.match(phrase(view), /facturée plus que le prix accordé/);
});

test('une prise de plusieurs sorties : un cadre chacune, à côté', async t => {
  const { s, reponse, tour } = monter(t),
    view = reponse(),
    sorties = [1, 2].map(n => ({ take: n, originalUrl: `/media/${n}`, thumbUrl: `/vignette/${n}` }));
  s.travail = travail({ record: prise('p1', 1, { outputs: sorties }) });
  await tour(view, demande({ autoAllow: true }));
  assert.deepEqual(
    cadres(view).map(cadre => cadre.getAttribute('aria-label')),
    ['Prise 1 · Image', 'Prise 2 · Image'],
  );
});

const PROMPTS = ['Un phare le soir', 'Un phare dans la brume', 'Un phare de jour', 'Un phare sous la pluie'];
const serie = (index, total) =>
  demande({ autoAllow: true, series: { id: 'S', index, total }, call: appel('appel1', { prompt: PROMPTS[0], series: PROMPTS.slice(1, total) }) });
const image = (index, plus = {}) => travail({ id: `job${index}`, proposal: { series: { index } }, record: prise(`p${index}`, index), ...plus });

test('une série : un cadre par image, chacun son mot ; la suivante remplit le cadre suivant ; un échec au deuxième retire le troisième', async t => {
  const { s, reponse, tour } = monter(t),
    view = reponse();
  s.travail = image(1);
  const premier = tour(view, serie(1, 3));
  assert.deepEqual(cadres(view).map(motDe), ['le soir', 'dans la brume', 'de jour']);
  await premier;
  const [un, deux] = cadres(view);
  assert.deepEqual([etats(view), motDe(deux)], [['faite', 'vide', 'vide'], 'dans la brume']);
  s.travail = image(2, { state: 'error', error: 'Plus de mémoire.', record: null });
  await tour(view, serie(2, 3));
  assert.deepEqual(cadres(view), [un, deux], 'le troisième ne viendra pas');
  assert.deepEqual([etats(view), echec(deux)], [['faite', 'ratee'], 'Plus de mémoire.']);
});

test('la réponse finie, les cadres d’une série qui ne viendront pas s’en vont', async t => {
  const { s, reponse, tour, creations } = monter(t),
    view = reponse();
  s.travail = image(1);
  await tour(view, serie(1, 3));
  assert.equal(cadres(view).length, 3);
  creations.finir(view);
  assert.deepEqual(etats(view), ['faite']);
});

test('une série arrêtée après deux images sur quatre le dit', async t => {
  const { s, reponse, tour } = monter(t),
    view = reponse(),
    arret = new AbortController();
  for (const index of [1, 2]) {
    s.travail = image(index);
    await tour(view, serie(index, 4));
  }
  s.travail = image(3, { state: 'generating', fraction: 0.5, record: null });
  const troisieme = tour(view, serie(3, 4), { signal: arret.signal });
  await souffle();
  arret.abort();
  assert.deepEqual(await troisieme, { stopped: true });
  assert.deepEqual([etats(view), phrase(view)], [['faite', 'faite'], 'Série arrêtée après 2 images sur 4.']);
});

test('derrière une autre : au bout de 400 ms, son cadre dit après quoi elle vient', async t => {
  const passer = horloge(t),
    { s, reponse, tour } = monter(t, { titreDe: id => (id === 'c2' ? 'Trois lumières' : '') }),
    view = reponse(),
    arret = new AbortController();
  s.travail = { id: 'autre', callId: 'x', state: 'generating', media: 'video', conversationId: 'c2' };
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  const fin = tour(view, demande({ autoAllow: true }), { signal: arret.signal });
  const [cadre] = cadres(view);
  await passer(399);
  assert.equal(motDe(cadre), '1344\u00a0×\u00a0768');
  await passer(1);
  assert.equal(motDe(cadre), 'Après la vidéo de « Trois lumières »');
  arret.abort();
  assert.deepEqual(await fin, { stopped: true });
});

test('vous écrivez autre chose pendant la demande : demande et cadres partent sans un mot', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    quitte = new AbortController();
  const fin = tour(view, demande(), { quitter: quitte.signal });
  assert.ok(attendue());
  quitte.abort();
  assert.deepEqual(await fin, {});
  assert.deepEqual([attendue(), cadres(view), ligne(view), s.partis('tours/t1/reponse')], [null, [], null, []]);
});

test('acceptée mais laissée à la file : le tour rend la main tout de suite, et le cadre va jusqu’à sa prise', async t => {
  const passer = horloge(t),
    { s, reponse, tour, attendue, creations } = monter(t),
    view = reponse();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  s.routes['tours/t1/reponse'] = () => {
    throw new Error('Le moteur est pris.');
  };
  const fin = tour(view, demande());
  const [cadre] = cadres(view);
  leBouton(attendue(), 'Créer').click();
  assert.deepEqual(await fin, {});
  await souffle();
  assert.deepEqual([cadres(view), etats(view)], [[cadre], ['vide']]);
  assert.equal(creations.suit('appel1'), true);
  s.travail = travail();
  s.file = [];
  await passer(1000);
  assert.deepEqual([cadres(view), etats(view)], [[cadre], ['faite']]);
});

test('(23/12) laissée à la file pendant qu’elle se fait, pour répondre à un message : le tour rend la main, le même cadre va jusqu’à sa prise', async t => {
  const passer = horloge(t),
    { s, reponse, tour, creations } = monter(t),
    view = reponse(),
    quitter = new AbortController();
  s.travail = enCours();
  const fin = tour(view, demande({ autoAllow: true }), { quitter: quitter.signal });
  await passer(600);
  const [cadre] = cadres(view),
    [metal, , pourcentage] = enRoute(cadre);
  assert.deepEqual(etats(view), ['encours']);
  // La file la tient, sa réponse finit ; la suivante commence dessous.
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'encours' }];
  quitter.abort();
  await passer(600);
  assert.deepEqual(await fin, {});
  creations.finir(view);
  creations.recu('appel1', resultat(appel(), { status: 'queued' }));
  assert.deepEqual([cadres(view), etats(view), creations.suit('appel1')], [[cadre], ['encours'], true]);
  // Son avancée continue là où elle en était : le même métal, le même pourcentage, et maintenant sa croix.
  assert.ok(metal && pourcentage);
  assert.deepEqual(enRoute(cadre), [metal, cadre.querySelector('.creation-arret'), pourcentage]);
  assert.ok(cadre.querySelector('.creation-arret'));
  s.travail = travail();
  s.file = [];
  await passer(1000);
  assert.deepEqual([cadres(view), etats(view)], [[cadre], ['faite']]);
  assert.equal(cadre.querySelector('canvas.metal'), null);
});

test('(23/12) une série laissée à la file à sa deuxième image : la suite vient dans ses cadres, la première reste', async t => {
  const passer = horloge(t),
    { s, reponse, tour } = monter(t),
    view = reponse(),
    quitter = new AbortController(),
    deux = index => demande({ autoAllow: true, series: { index, total: 3 } }),
    faite = index => image(index, { proposal: { series: { index, total: 3 } } });
  s.travail = faite(1);
  const premiere = tour(view, deux(1));
  await passer(1000);
  assert.equal((await premiere).record.id, 'p1');
  s.travail = { ...faite(2), ...enCours(), id: faite(2).id, proposal: { series: { index: 2, total: 3 } } };
  const seconde = tour(view, deux(2), { quitter: quitter.signal });
  await passer(600);
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'encours' }];
  quitter.abort();
  await passer(600);
  assert.deepEqual(await seconde, {});
  await souffle();
  assert.deepEqual(etats(view), ['faite', 'encours', 'vide']);
  s.travail = faite(2);
  await passer(1000);
  assert.deepEqual(etats(view), ['faite', 'faite', 'vide']);
  s.travail = faite(3);
  s.file = [];
  await passer(1000);
  assert.deepEqual(etats(view), ['faite', 'faite', 'faite']);
});

/** Ce que « Modifier » ou « Animer » d'une prise proposent ensuite. */
const proposee = plus => demande({ requestId: 'r9', approvalToken: 'j9', call: appel('action9'), cadre: { media: 'video', largeur: 768, hauteur: 512 }, ...plus });

test('(22/12) acceptée d’une autre fenêtre : sa demande s’en va, et son cadre la suit sans répondre une seconde fois', async t => {
  const passer = horloge(t),
    { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    acceptee = new AbortController(),
    fin = tour(view, demande(), { prise: () => ({ acceptee: acceptee.signal, rangee: new AbortController().signal }) });
  assert.ok(attendue());
  s.travail = enCours();
  acceptee.abort();
  await passer();
  assert.deepEqual([attendue(), etats(view)], [null, ['encours']]);
  s.travail = travail();
  await passer(600);
  assert.equal((await fin).record.id, 'p1');
  assert.deepEqual(s.partis('tours/t1/reponse'), []);
});

test('(22/12) acceptée derrière une autre : la page ne garde pas sa demande ouverte jusqu’à son départ, la file la lui montre', async t => {
  // Le navigateur ne tient que six demandes à la fois : cinq créations en attente, et la page ne disait plus rien au serveur.
  const passer = horloge(t),
    { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    rangee = new AbortController();
  s.routes['tours/t1/reponse'] = () => new Promise(() => {});
  const fin = tour(view, demande(), { prise: () => ({ acceptee: new AbortController().signal, rangee: rangee.signal }) });
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  leBouton(attendue(), 'Créer').click();
  await passer();
  assert.deepEqual(s.lachees, []);
  rangee.abort();
  await passer();
  assert.deepEqual([s.lachees, attendue(), cadres(view).length], [['tours/t1/reponse'], null, 1]);
  s.travail = travail();
  s.file = [];
  await passer(1000);
  assert.equal((await fin).record.id, 'p1');
});

test('(22/12) une payante qui ne peut pas partir tout de suite : sa demande revient avec la raison, et repart d’un clic', async t => {
  const { s, reponse, tour, attendue } = monter(t),
    view = reponse(),
    raison = 'Une création est déjà en cours : une à la fois.';
  let essais = 0;
  s.routes['tours/t1'] = () => ({ attente: { requestId: 'r1', autoAllow: false } });
  s.routes['tours/t1/reponse'] = () => {
    if (essais++) return travail();
    throw new Error(raison);
  };
  const fin = tour(view, payante());
  leBouton(attendue(), 'Créer · 0,42 $').click();
  await souffle();
  assert.ok(attendue().querySelector('.demande-phrase').textContent.startsWith(raison));
  assert.deepEqual(etats(view), ['vide']);
  leBouton(attendue(), 'Créer · 0,42 $').click();
  assert.equal((await fin).record.id, 'p1');
  assert.equal(s.partis('tours/t1/reponse').length, 2);
});

test('(22/12) la réponse finie, ce qui attend encore dans la file garde son cadre', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    view = reponse();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await passer();
  creations.finir(view);
  assert.equal(cadres(view).length, 1);
  s.travail = travail();
  s.file = [];
  await passer(1000);
  assert.deepEqual(etats(view), ['faite']);
});

test('(22/12) la conversation rouverte pendant qu’une création s’y fait : son nouveau cadre la suit, l’ancien ne regarde plus', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    [avant, apres] = [reponse(), reponse()],
    attend = resultat(appel(), { status: 'queued' });
  s.travail = enCours();
  relire(avant, appel(), attend);
  await passer();
  relire(apres, appel(), attend);
  await passer(600);
  const regards = s.lus('tools/job');
  await passer(600);
  assert.equal(s.lus('tools/job') - regards, 1, 'un seul regard à la fois');
  s.travail = travail();
  await passer(600);
  assert.deepEqual([etats(avant), etats(apres)], [[], ['faite']]);
  assert.equal(creations.recu('appel1', resultat(appel(), { status: 'success', run_id: 'p1' })), true);
});

/** Son métal, sa croix, et où elle en est. */
const enRoute = cadre => [cadre.querySelector('canvas.metal'), cadre.querySelector('.creation-arret'), cadre.querySelector('.pourcentage')];
test('(23/12) la conversation redessinée pendant qu’une création s’y fait : le même cadre y passe, sans repartir de rien', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations, evenements } = monter(t),
    [avant, apres, encore] = [reponse(), reponse(), reponse()],
    attend = resultat(appel(), { status: 'queued' });
  s.travail = enCours();
  relire(avant, appel(), attend);
  await passer();
  const [cadre] = cadres(avant),
    vivant = enRoute(cadre);
  assert.ok(vivant.every(Boolean));
  // Redessinée deux fois, avant que le serveur n'ait rien redit : il se fait toujours, sous le même métal, avec sa croix.
  for (const [ancienne, view] of [
    [avant, apres],
    [apres, encore],
  ]) {
    relire(view, appel(), attend);
    assert.deepEqual([cadres(ancienne), cadres(view), etats(view)], [[], [cadre], ['encours']]);
    assert.deepEqual(enRoute(cadre), vivant);
  }
  await passer(600);
  assert.equal(evenements.filter(({ type }) => type === 'start').length, 1, 'suivie une seule fois');
  vivant[1].click();
  await souffle();
  assert.deepEqual(s.partis('tools/cancel'), [{ jobId: 'job1' }]);
  s.travail = enCours({ state: 'cancelled', phase: 'fin', fraction: 1, part: 0.47 });
  await passer(600);
  // Sa fin se dit dans la réponse à l'écran, avec la part que le serveur a retenue.
  assert.deepEqual([cadres(encore), phrase(encore), ligne(avant), ligne(apres)], [[], 'Image arrêtée à 47\u00a0%.', null, null]);
  assert.equal(creations.recu('appel1', resultat(appel(), { status: 'cancelled' })), false);
});

test('(23/12) redessinée au milieu d’une série : la prise faite se relit, l’image qui se fait garde son cadre, les autres viennent', async t => {
  const passer = horloge(t),
    { s, reponse, relire } = monter(t),
    [avant, apres] = [reponse(), reponse()],
    un = appel('appel1', { prompt: 'Un phare', series: ['Un port', 'Une île'] }),
    au = (index, plus) => ({ ...travail({ id: 'job' + index, record: prise('p' + index, index) }), ...plus, proposal: { series: { index, total: 3 } } }),
    seFait = index => au(index, { state: 'generating', phase: 'creation', fraction: 0.3, record: null });
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'encours' }];
  s.travail = seFait(1);
  relire(avant, un, resultat(un, { status: 'queued' }));
  await passer();
  s.travail = au(1);
  await passer(600);
  s.travail = seFait(2);
  await passer(1000);
  assert.deepEqual(etats(avant), ['faite', 'encours', 'vide']);
  const [, seconde, troisieme] = cadres(avant);
  relire(apres, un, resultat(un, { status: 'partial', asked: 3, made: 1, message: 'Série en cours : 1 sur 3.', images: [{ run_id: 'p1' }] }));
  assert.deepEqual(cadres(apres).slice(1), [seconde, troisieme]);
  assert.equal(etats(apres)[1], 'encours');
  s.travail = au(2);
  await passer(600);
  s.travail = seFait(3);
  await passer(1000);
  s.travail = au(3);
  s.file = [];
  await passer(600);
  assert.deepEqual([cadres(apres).slice(1), etats(apres).slice(1)], [[seconde, troisieme], ['faite', 'faite']]);
});

test('(23/12) lancée d’une prise, sa conversation redessinée : le même cadre, et sa fin sous lui', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations, attendue } = monter(t),
    [avant, apres] = [reponse(), reponse()];
  s.travail = enCours({ callId: 'action9' });
  const fin = creations.dUnePrise({ view: avant, talkId: 'c1', forme: { media: 'video' }, proposer: async () => proposee() });
  await souffle();
  leBouton(attendue() ?? avant.message, 'Créer').click();
  await passer();
  const [cadre] = cadres(avant);
  assert.deepEqual(etats(avant), ['encours']);
  relire(apres, appel('action9'), resultat(appel('action9'), { status: 'queued' }));
  assert.deepEqual([cadres(avant), cadres(apres), etats(apres)], [[], [cadre], ['encours']]);
  s.travail = travail({ callId: 'action9', state: 'error', record: null, error: 'Trop peu de mémoire.' });
  await passer(600);
  assert.equal((await fin).failed, true);
  assert.deepEqual([cadres(avant), etats(apres)], [[], ['ratee']]);
});

test('(22/12) lancée d’une prise, retirée de la file avant de se faire : son cadre s’en va tout de suite', async t => {
  const passer = horloge(t),
    { s, reponse, creations } = monter(t),
    view = reponse(),
    fin = creations.dUnePrise({ view, talkId: 'c1', forme: { media: 'image' }, proposer: async () => demande() });
  await passer();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  leBouton(view.message, 'Créer').click();
  await passer();
  assert.equal(cadres(view).length, 1);
  // Le serveur l'a retirée de la conversation : l'événement ne porte pas de résultat.
  s.file = [];
  assert.equal(creations.recu('appel1'), true);
  await passer();
  assert.deepEqual([cadres(view), await fin], [[], { refusee: true }]);
});

test('(22/12) sortie de la file sans prise ni échec : son cadre part, et ce que le serveur en écrit ensuite se dessine', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    view = reponse();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await passer();
  s.file = [];
  for (let regard = 0; regard < 3; regard++) await passer(1000);
  assert.deepEqual(cadres(view), []);
  assert.equal(creations.recu('appel1', resultat(appel(), { status: 'error', message: 'Non.' })), false);
});

test('(22/12) Axolithe redémarre pendant qu’elle se fait : la file la refait, et le même cadre la montre', async t => {
  const passer = horloge(t),
    { s, reponse, creations } = monter(t),
    view = reponse(),
    fin = creations.dUnePrise({ view, talkId: 'c1', forme: { media: 'image' }, proposer: async () => demande() });
  await passer();
  s.travail = enCours();
  leBouton(view.message, 'Créer').click();
  await passer();
  // Relancé : plus de travail, elle attend de nouveau ; puis elle se refait sous un autre travail.
  s.travail = null;
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  await passer(600);
  await passer(1000);
  assert.deepEqual([cadres(view).length, phrase(view)], [1, '']);
  s.travail = enCours({ id: 'job2', fraction: 0.1 });
  await passer(1000);
  assert.equal(cadres(view)[0].querySelector('.pourcentage').textContent, '10\u00a0%');
  s.travail = travail({ id: 'job2' });
  await passer(600);
  assert.equal((await fin).record.id, 'p1');
  assert.deepEqual(etats(view), ['faite']);
});

test('(22/12) « × 4 » choisi sur sa demande, puis laissée à la file : chaque image vient, d’après ce que le serveur en dit', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    view = reponse(),
    quatre = index => image(index, { proposal: { series: { index, total: 4 } } });
  s.travail = quatre(1);
  // L'appel n'en demandait qu'une.
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await passer();
  assert.equal(etats(view)[0], 'faite');
  for (const index of [2, 3, 4]) {
    creations.recu('appel1', resultat(appel(), { status: 'partial', asked: 4, images: [] }));
    s.travail = quatre(index);
    await passer(1000);
  }
  assert.deepEqual(etats(view), ['faite', 'faite', 'faite', 'faite']);
});

test('(22/12) relue au milieu d’une série : ce qui est fait, puis la suivante qui attend dans la file ; sinon elle est arrêtée', async t => {
  const passer = horloge(t),
    { s, reponse, relire } = monter(t),
    entre = resultat(appel(), {
      status: 'partial',
      asked: 3,
      images: [{ status: 'success', run_id: 'p1' }, { status: 'success', run_id: 'p2' }],
      message: 'La série a été interrompue avant sa fin : 2 images sur 3 sont faites.',
    });
  s.prises = [prise('p1', 1), prise('p2', 2)];
  const arretee = reponse();
  relire(arretee, appel(), entre);
  await passer();
  assert.equal(phrase(arretee), 'Série arrêtée après 2 images sur 3.');

  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  const suivie = reponse();
  relire(suivie, appel(), entre);
  await passer();
  voir(suivie.message);
  await passer();
  assert.deepEqual([etats(suivie).slice(0, 2), cadres(suivie).length, phrase(suivie)], [['faite', 'faite'], 3, '']);
  s.travail = image(3);
  s.file = [];
  await passer(1000);
  assert.deepEqual(etats(suivie), ['faite', 'faite', 'faite']);
});

test('(22/12) « Refaire » une création arrêtée : son cadre montre celle qui se refait, pas la fin de la première', async t => {
  const passer = horloge(t),
    { s, reponse, relire } = monter(t),
    view = reponse();
  // Le dernier travail du serveur est encore celui qu'on a arrêté : le même appel, le même rang.
  s.travail = travail({ state: 'cancelled', record: null });
  relire(view, appel(), resultat(appel(), { status: 'cancelled' }));
  s.routes['tools/again'] = () => demande({ requestId: 'r2', remplace: 'appel1' });
  leBouton(ligne(view), 'Refaire').click();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  await passer();
  const montres = () => view.message.querySelectorAll('.creation').map(cadre => cadre.dataset.etat);
  assert.deepEqual([montres().length, phrase(view)], [1, '']);
  s.travail = enCours({ id: 'job2' });
  await passer(1000);
  assert.deepEqual(montres(), ['encours']);
  s.travail = travail({ id: 'job2' });
  s.file = [];
  await passer(600);
  assert.deepEqual([montres(), phrase(view)], [['faite'], '']);
});

test('(22/12) « Refaire » une série coupée après deux images sur quatre : les deux qui manquent viennent, et rien d’autre', async t => {
  const passer = horloge(t),
    { s, reponse, relire } = monter(t),
    view = reponse(),
    refaite = index => travail({ id: `refaite${index}`, proposal: { series: { index } }, record: prise(`p${index + 2}`, index + 2) });
  s.prises = [prise('p1', 1), prise('p2', 2)].map((une, rang) => ({ ...une, callId: 'appel1', createdAt: `0${rang}` }));
  s.travail = image(3, { state: 'cancelled', record: null });
  relire(view, appel(), resultat(appel(), { status: 'partial', asked: 4, images: s.prises.map(({ id }) => ({ status: 'success', run_id: id })), message: 'La série a été arrêtée par l’utilisateur après 2 images sur 4.' }));
  await passer();
  voir(view.message);
  await passer();
  s.routes['tools/again'] = () => demande({ requestId: 'r2', remplace: 'appel1', series: { id: 'S', index: 1, total: 2 } });
  leBouton(ligne(view), 'Refaire').click();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'encours' }];
  await passer();
  const refaits = () => view.message.querySelectorAll('.creation').map(cadre => cadre.getAttribute('aria-label') ?? '');
  assert.equal(refaits().length, 4);
  for (const index of [1, 2]) {
    s.travail = refaite(index);
    if (index === 2) s.file = [];
    s.prises = [...s.prises, { ...prise(`p${index + 2}`, index + 2), callId: 'appel1', createdAt: `1${index}` }];
    await passer(1000);
  }
  assert.deepEqual(refaits(), [1, 2, 3, 4].map(numero => `Prise ${numero} · Image`));
});

test('(22/12) arrêtée trop tard, sa prise est faite : la page sait qu’elle est à redessiner', async t => {
  const { s, reponse, tour, attendue, creations } = monter(t),
    view = reponse(),
    arret = new AbortController(),
    faite = [resultat(appel(), { status: 'success', run_id: 'p1' })];
  s.routes['tours/t1/reponse'] = () => (s.travail = enCours());
  const fin = tour(view, demande(), { signal: arret.signal });
  leBouton(attendue(), 'Créer').click();
  await souffle();
  arret.abort();
  assert.deepEqual(await fin, { stopped: true });
  assert.equal(creations.aRedessiner([resultat(appel(), { status: 'cancelled' })]), false, 'elle l’a déjà dit');
  await tour(reponse(), demande({ autoAllow: true }), { signal: arret.signal });
  assert.equal(creations.aRedessiner([resultat(appel('autre'), { status: 'success', run_id: 'p9' })]), false);
  assert.equal(creations.aRedessiner(faite), true);
  assert.equal(creations.aRedessiner(faite), false, 'une fois');
});

test('(22/12) Axolithe s’arrête net pendant la création d’une réponse : son cadre part, et la conversation dit comment la refaire', async t => {
  const passer = horloge(t),
    { s, reponse, tour, attendue, creations } = monter(t),
    view = reponse(),
    quitter = new AbortController();
  s.routes['tours/t1/reponse'] = () => (s.travail = enCours());
  const fin = tour(view, demande(), { quitter: quitter.signal });
  leBouton(attendue(), 'Créer').click();
  await passer();
  assert.deepEqual(etats(view), ['encours']);
  // Relancé : plus de travail, rien dans la file ; le tour est interrompu.
  s.travail = null;
  quitter.abort({});
  for (let regard = 0; regard < 4; regard++) await passer(600);
  assert.deepEqual([await fin, cadres(view)], [{}, []]);
  assert.equal(creations.aRedessiner([resultat(appel(), { status: 'cancelled', unanswered: true })]), true);
});

test('lancée d’une prise : son mot pendant la préparation, et sa croix l’arrête sans rien laisser', async t => {
  const { reponse, creations, notes } = monter(t),
    view = reponse();
  const fin = creations.dUnePrise({
    view,
    talkId: 'c1',
    forme: { media: 'video', largeur: 768, hauteur: 512 },
    mot: 'Axolithe écrit le mouvement…',
    proposer: signal => new Promise((_, refuse) => signal.addEventListener('abort', () => refuse(signal.reason))),
  });
  const [cadre] = cadres(view);
  assert.deepEqual([cadre.dataset.media, motDe(cadre)], ['video', 'Axolithe écrit le mouvement…']);
  cadre.querySelector('.creation-arret').click();
  assert.deepEqual(await fin, { refusee: true });
  assert.deepEqual([cadres(view), notes], [[], []]);
});

test('lancée d’une prise : sa demande est sous le cadre, pas dans la file des demandes ; « Créer » la met dans la file du serveur', async t => {
  const { s, reponse, creations, attendue } = monter(t),
    view = reponse();
  const fin = creations.dUnePrise({ view, talkId: 'c1', forme: { media: 'video' }, proposer: async () => proposee() });
  await souffle();
  assert.equal(attendue(), null);
  const bloc = view.message.querySelector('.demande');
  assert.equal(view.message.children.indexOf(bloc), view.message.children.indexOf(view.generations) + 1);
  assert.equal(bloc.querySelector('.demande-titre').textContent, 'Créer une image');
  s.travail = travail({ callId: 'action9' });
  leBouton(bloc, 'Créer').click();
  assert.equal((await fin).record.id, 'p1');
  assert.deepEqual(s.partis('file'), [{ requestId: 'r9', approvalToken: 'j9', trace: 'studio', conversationId: 'c1', project: 'p1' }]);
  assert.deepEqual([view.message.querySelector('.demande'), etats(view)], [null, ['faite']]);
});

test('lancée d’une prise et payante : elle part tout de suite, avec l’accord de son prix', async t => {
  const { s, reponse, creations } = monter(t),
    view = reponse(),
    cloud = { agreement: 'a9', priceLabel: '1,20 $', accountName: 'OpenRouter' };
  s.routes['tools/execute'] = () => travail({ callId: 'action9' });
  const fin = creations.dUnePrise({ view, talkId: 'c1', forme: { media: 'video' }, proposer: async () => proposee({ cloud }) });
  await souffle();
  leBouton(view.message.querySelector('.demande'), 'Créer · 1,20 $').click();
  await fin;
  assert.deepEqual(s.partis('tools/execute'), [{ requestId: 'r9', approvalToken: 'j9', trace: 'studio', permission: 'once', cloudAgreement: 'a9' }]);
  assert.deepEqual(s.partis('file'), []);
});

test('lancée du Studio : sa prise dans la conversation ; arrêtée là-bas, rien ne s’en dit ; ratée, son cadre le dit', async t => {
  const { reponse, creations } = monter(t),
    lancee = async fin => {
      const view = reponse(),
        dit = await creations.duStudio({ view, request: demande(), talkId: 'c1', signal: new AbortController().signal, partir: async () => fin });
      return { view, dit };
    };
  const faite = await lancee(travail());
  assert.deepEqual([etats(faite.view), faite.dit.record.id], [['faite'], 'p1']);
  const arretee = await lancee(travail({ state: 'cancelled', record: null }));
  assert.deepEqual([arretee.dit, ligne(arretee.view)], [{ stopped: true }, null]);
  const echouee = await lancee(travail({ state: 'error', error: 'Mémoire vidéo épuisée.', record: null }));
  assert.deepEqual([etats(echouee.view), echec(cadres(echouee.view)[0])], [['ratee'], 'Mémoire vidéo épuisée.']);
  assert.equal(echouee.dit.failed, true);
});

test('payante, arrêtée une fois partie : le Studio et sa conversation disent qu’elle sera payée ; pas partie, rien', async t => {
  const DEPENSE = 'Axolithe ne suit plus cette vidéo : elle continue chez Runware et sera payée.',
    { reponse, creations, s } = monter(t),
    arretee = async cloud => {
      const view = reponse(),
        halte = new AbortController();
      s.travail = enCours({ cloud: {} });
      const dite = creations.duStudio({ view, request: payante(), talkId: 'c1', signal: halte.signal, partir: async () => s.travail });
      await souffle();
      s.travail = travail({ state: 'cancelled', record: null, error: cloud.sent ? DEPENSE : 'Création arrêtée.', cloud });
      halte.abort();
      return { dit: await dite, view };
    };
  const payee = await arretee({ sent: true });
  assert.deepEqual(payee.dit, { stopped: true, depense: DEPENSE });
  assert.match(ligne(payee.view).textContent, new RegExp(DEPENSE));
  const gratuite = await arretee({});
  assert.deepEqual([gratuite.dit, ligne(gratuite.view)], [{ stopped: true }, null]);
});

/* ---------- une conversation rouverte */

test('relue faite : son cadre, puis sa prise quand on le voit ; rien n’est dessiné avant', async t => {
  const { s, reponse, relire, evenements } = monter(t),
    view = reponse();
  s.prises = [prise('p1', 1)];
  assert.equal(relire(view, appel(), resultat(appel(), { status: 'success', run_id: 'p1' })), true);
  await souffle();
  assert.deepEqual(etats(view), ['vide'], 'hors de l’écran, rien');
  voir(view.generations);
  await souffle();
  const [cadre] = cadres(view);
  assert.deepEqual([etats(view), cadre.getAttribute('aria-label')], [['faite'], 'Prise 1 · Image']);
  assert.deepEqual([cadre.querySelector('img').loading, cadre.querySelector('img').decoding], ['lazy', 'async']);
  assert.deepEqual(evenements, [], 'une prise relue ne dit rien à la miniature');
});

test('relue : les prises d’une conversation ne sont lues qu’une fois pour toutes ses créations', async t => {
  const { s, reponse, relire } = monter(t),
    views = [reponse(), reponse(), reponse()];
  s.prises = ['p1', 'p2', 'p3'].map((id, rang) => prise(id, rang + 1));
  views.forEach((view, rang) => relire(view, appel(`a${rang}`), resultat(appel(`a${rang}`), { status: 'success', run_id: `p${rang + 1}` })));
  for (const view of views) voir(view.generations);
  await souffle();
  assert.equal(s.lus('gallery/c1?images=0'), 1);
  assert.deepEqual(views.map(etats), [['faite'], ['faite'], ['faite']]);
});

const SERIE = appel('appel1', { prompt: PROMPTS[0], series: PROMPTS.slice(1, 3) });
async function relue(t, contenu, { un = appel(), plus = {}, prises = [prise('p1', 1), prise('p2', 2), prise('p3', 3)], options } = {}) {
  const monte = monter(t, options),
    view = monte.reponse();
  monte.s.prises = prises;
  const montre = monte.relire(view, un, resultat(un, contenu, plus));
  voir(view.generations);
  await souffle();
  return { ...monte, view, montre };
}

test('relue : une série entière, arrêtée, ou dont une image a échoué', async t => {
  const images = ids => ids.map(id => ({ status: 'success', run_id: id }));
  const entiere = await relue(t, { status: 'success', images: images(['p1', 'p2', 'p3']) }, { un: SERIE });
  assert.deepEqual([etats(entiere.view), ligne(entiere.view)], [['faite', 'faite', 'faite'], null]);

  const arretee = await relue(t, { status: 'partial', images: images(['p1']), message: 'Série arrêtée par l’utilisateur : 1 image sur 3 a été faite.' }, { un: SERIE });
  assert.deepEqual([etats(arretee.view), phrase(arretee.view)], [['faite'], 'Série arrêtée après 1 image sur 3.']);
  assert.deepEqual(motsDesBoutons(ligne(arretee.view)), ['Refaire', 'Modifier']);

  const echouee = await relue(t, { status: 'partial', images: [...images(['p1']), { status: 'error', message: 'Plus de mémoire.' }], message: 'Série interrompue.' }, { un: SERIE });
  assert.deepEqual([etats(echouee.view), echec(cadres(echouee.view)[1])], [['faite', 'ratee'], 'Plus de mémoire.']);
});

test('relue : refusée, avec « Modifier » seul ; refusée en écrivant autre chose, il n’en reste rien', async t => {
  const refusee = await relue(t, { status: 'denied', cancelled: 'card' });
  assert.deepEqual([cadres(refusee.view), phrase(refusee.view), motsDesBoutons(ligne(refusee.view))], [[], 'Image refusée.', ['Modifier']]);
  const laissee = await relue(t, { status: 'denied' });
  assert.deepEqual([cadres(laissee.view), ligne(laissee.view), laissee.montre], [[], null, false]);
});

test('relue : arrêtée, avec la part qu’elle avait faite', async t => {
  const { view } = await relue(t, { status: 'cancelled' }, { plus: { part: 0.42 } });
  assert.deepEqual([phrase(view), motsDesBoutons(ligne(view))], ['Image arrêtée à 42\u00a0%.', ['Refaire', 'Modifier']]);
  assert.equal(view.arretDit, true);
});

test('relue : ratée, avec la taille plus petite proposée alors ; une création perdue de vue dit pourquoi', async t => {
  const refaire = { mot: '1024 × 576', change: { width: 1024, height: 576 } },
    contenu = { status: 'error', message: 'Mémoire vidéo épuisée.' };
  const { view } = await relue(t, contenu, { plus: { refaire } });
  const [cadre] = cadres(view);
  assert.deepEqual([etats(view), echec(cadre), motsDesBoutons(cadre)], [['ratee'], 'Mémoire vidéo épuisée.', ['Refaire en 1024 × 576', 'Modifier']]);
  const perdue = await relue(t, contenu, { options: { perdues: async () => new Map([['appel1', 'Axolithe s’est arrêté pendant cette création payante.']]) } });
  assert.equal(echec(cadres(perdue.view)[0]), 'Axolithe s’est arrêté pendant cette création payante.');
});

test('relue : encore dans la file, elle est suivie jusqu’à sa prise', async t => {
  const monte = monter(t),
    view = monte.reponse();
  monte.s.travail = travail();
  monte.relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await souffle();
  assert.deepEqual([etats(view), monte.creations.suit('appel1')], [['faite'], true]);
});

test('(0.6.82) suivie hors d’une réponse, la croix de son cadre l’arrête : son travail par son identifiant', async t => {
  const passer = horloge(t),
    { s, reponse, relire } = monter(t),
    view = reponse();
  s.travail = enCours();
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await souffle();
  const [cadre] = cadres(view);
  cadre.querySelector('.creation-arret').click();
  await souffle();
  assert.deepEqual(s.partis('tools/cancel'), [{ jobId: 'job1' }]);
  s.travail = enCours({ state: 'cancelled' });
  await passer(600);
  assert.deepEqual([cadres(view), phrase(view)], [[], 'Image arrêtée à 42\u00a0%.']);
});

test('encore dans la file, sa croix l’en retire ; le serveur l’écrit, et son cadre part', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    view = reponse();
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await souffle();
  cadres(view)[0].querySelector('.creation-arret').click();
  await souffle();
  assert.deepEqual(s.partis('file/retirer'), [{ id: 'f1' }]);
  assert.equal(creations.recu('appel1', { content: '{"status":"denied","cancelled":"card"}' }), false, 'la conversation est à redessiner');
  await passer(1000);
  assert.deepEqual(cadres(view), []);
});

test('une autre a pris sa place entre deux regards : sa prise le dit', async t => {
  const passer = horloge(t),
    { s, reponse, tour } = monter(t),
    view = reponse();
  s.travail = enCours();
  const fin = tour(view, demande({ autoAllow: true }));
  await souffle();
  s.travail = { id: 'job2', callId: 'autre', state: 'generating' };
  s.prises = [prise('p1', 1, { callId: 'appel1' })];
  await passer(600);
  assert.equal((await fin).record.id, 'p1');
  assert.deepEqual([etats(view), s.partis('tools/cancel')], [['faite'], []]);
});

test('relue sans réponse : avec les prises de son appel quand elle s’est faite, sinon elle le dit', async t => {
  const contenu = { status: 'cancelled', unanswered: true };
  const faite = await relue(t, contenu, { prises: [prise('p1', 1, { callId: 'appel1' })] });
  assert.deepEqual([etats(faite.view), ligne(faite.view)], [['faite'], null]);
  const sans = await relue(t, contenu, { prises: [prise('p1', 1, { callId: 'autre' })] });
  assert.deepEqual([cadres(sans.view), phrase(sans.view), motsDesBoutons(ligne(sans.view))], [[], 'Proposition restée sans réponse.', ['Modifier']]);
});

test('(0.6.583) relue : une prise dont le fichier a été supprimé le dit, sans image cassée', async t => {
  for (const efface of [{ gone: true }, { outputs: [{ take: 1, removed: true }] }]) {
    const { view, s } = await relue(t, { status: 'success', run_id: 'p1' }, { prises: [prise('p1', 1, efface)] });
    const [cadre] = cadres(view);
    assert.deepEqual([etats(view), echec(cadre), cadre.querySelector('img').hidden, motsDesBoutons(cadre)], [['ratee'], DELETED, true, []]);
    assert.equal(s.lus('gallery/c1/p1'), 0, 'son fichier n’est pas demandé');
  }
});

test('relue : d’une prise à plusieurs sorties, celles encore là, à leur place', async t => {
  const outputs = [{ gone: true }, { take: 123, thumbUrl: '/vignette/gardee' }, { removed: true }],
    { view, ouvertes } = await relue(t, { status: 'success', run_id: 'p1' }, { prises: [prise('p1', 1, { outputs })] });
  assert.equal(cadres(view).length, 1);
  leBouton(cadres(view)[0], 'Voir en grand : Prise 123').click();
  assert.deepEqual(ouvertes, [['p1', 1]]);
});

test('relue : une prise à la corbeille se dit dans les mots du serveur, une autre absence avec sa raison', async t => {
  for (const [erreur, dite] of [
    ['Cette prise est à la corbeille.', 'Cette prise est à la corbeille.'],
    ['Lecture impossible.', 'Original indisponible : Lecture impossible.'],
  ]) {
    const monte = monter(t),
      view = monte.reponse();
    monte.s.routes['gallery/c1/p9'] = () => {
      throw new Error(erreur);
    };
    monte.relire(view, appel(), resultat(appel(), { status: 'success', run_id: 'p9' }));
    await souffle();
    assert.equal(monte.s.lus('gallery/c1/p9'), 0, 'pas demandée tant qu’on ne la voit pas');
    voir(view.generations);
    await souffle();
    assert.equal(echec(cadres(view)[0]), dite);
  }
});

test('(0.6.81) « recu » : vrai pour une création suivie ici ; retirée de la file, faux, et son cadre est parti', async t => {
  const passer = horloge(t),
    { s, reponse, relire, creations } = monter(t),
    view = reponse();
  assert.equal(creations.recu('appel1', { content: '{"status":"success"}' }), false, 'pas suivie ici');
  s.file = [{ id: 'f1', callId: 'appel1', etat: 'attend' }];
  relire(view, appel(), resultat(appel(), { status: 'queued' }));
  await passer(1000);
  assert.deepEqual([etats(view), creations.suit('appel1')], [['vide'], true]);
  assert.equal(creations.recu('appel1', { content: '{"status":"success"}' }), true);
  assert.equal(creations.recu('appel1', { content: '{"status": "cancelled"}' }), false);
  await souffle();
  assert.deepEqual([cadres(view), creations.suit('appel1'), ligne(view)], [[], false, null]);
});

/* ---------- la prise dans son cadre */

test('une image : la petite d’abord, l’originale seulement quand la petite serait floue', t => {
  const { poserLaPrise, reponse } = monter(t),
    cadre = ajouter(reponse().generations);
  poserLaPrise(cadre, prise('p1', 1), 0);
  const img = cadre.element.querySelector('img');
  assert.equal(img.src, '/vignette/p1');
  Object.assign(img, { complete: true, naturalWidth: 320, clientWidth: 330 });
  voir(cadre.element);
  assert.equal(img.src, '/vignette/p1', 'assez fine à cette taille');
  img.clientWidth = 900;
  voir(cadre.element);
  assert.equal(img.src, '/media/p1');
});

test('une vidéo : son fichier d’origine, lu à la demande, par le lecteur d’Axolithe ; hors de l’écran, elle s’arrête et rend ce qu’elle a lu', t => {
  const { poserLaPrise, reponse } = monter(t),
    film = plus => prise('v1', 4, { mediaType: 'video', parameters: { width: 768, height: 512, frames: 121, fps: 24 }, ...plus });
  const cadre = ajouter(reponse().generations);
  poserLaPrise(cadre, film(), 0);
  const video = cadre.element.querySelector('video');
  assert.deepEqual([video.getAttribute('src'), video.getAttribute('preload'), video.hasAttribute('controls'), video.controls], ['/media/v1', 'none', false, false]);
  assert.ok(cadre.element.querySelector('.take-player'), 'le lecteur d’Axolithe, jamais celui du navigateur');
  assert.equal(cadre.element.getAttribute('aria-label'), 'Prise 4 · Vidéo');
  const sans = ajouter(reponse().generations);
  poserLaPrise(sans, film({ outputs: [{ take: 5, originalUrl: '/media/v2' }] }), 0);
  assert.equal(sans.element.querySelector('video').getAttribute('preload'), 'metadata', 'sans petite image, sa première en tient lieu');

  const faits = [];
  Object.assign(video, { pause: () => faits.push('pause'), load: () => faits.push('load') });
  voir(cadre.element, false);
  assert.deepEqual(faits, [], 'jamais lue : rien à rendre');
  video.dire('play');
  voir(cadre.element, false);
  assert.deepEqual(faits, ['pause', 'load']);
});

test('un son se lit dans son cadre, qui dit sa durée ; rien n’en est lu avant', t => {
  const { poserLaPrise, reponse } = monter(t),
    cadre = ajouter(reponse().generations, { media: 'audio', secondes: 6.04 });
  assert.equal(motDe(cadre.element), '06.04\u00a0S');
  poserLaPrise(cadre, prise('s1', 2, { mediaType: 'audio', parameters: { seconds: 6.04 } }), 0);
  const son = cadre.element.querySelector('audio');
  assert.deepEqual([son.getAttribute('src'), son.getAttribute('preload')], ['/media/s1', 'none']);
  assert.ok(leBouton(cadre.element, 'Lire Prise 2'));
  assert.equal(cadre.element.querySelector('.creation-temps').textContent, '06.04\u00a0S');
});

/* ---------- les petites pièces */

test('une série dit ce qui distingue ses images, quand c’est court', () => {
  assert.deepEqual(ceQuiLesDistingue(PROMPTS.slice(0, 3)), ['le soir', 'dans la brume', 'de jour']);
  assert.deepEqual(ceQuiLesDistingue(['Un chat, de face.', 'Un chat, de profil.']), ['face', 'profil']);
  // Pareils, trop longs, seuls, ou pas des textes : leur taille les dira.
  assert.deepEqual(ceQuiLesDistingue(['Un chat', 'Un chat']), []);
  assert.deepEqual(ceQuiLesDistingue(['Un chat', 'Un chien qui court sur une plage au coucher du soleil']), []);
  assert.deepEqual(ceQuiLesDistingue(['Un chat']), []);
  assert.deepEqual(ceQuiLesDistingue(['Un chat', 3]), []);
});

test('ce qui est arrivé, en quelques mots', () => {
  assert.equal(finDite('image', 'refusé'), 'Image refusée.');
  assert.equal(finDite('image', 'refusé', { nombre: 3 }), 'Images refusées.');
  assert.equal(finDite('video', 'arrêté', { part: 0.42 }), 'Vidéo arrêtée à 42\u00a0%.');
  assert.equal(finDite('audio', 'arrêté'), 'Son arrêté.');
  assert.equal(finDite('object', 'refusé', { nombre: 2 }), 'Objets 3D refusés.');
  assert.equal(serieDite('image', 2, 4), 'Série arrêtée après 2 images sur 4.');
  assert.equal(serieDite('video', 1, 3), 'Série arrêtée après 1 vidéo sur 3.');
});

test('pourquoi un geste ne peut pas se faire ici, d’après ce que le serveur dit', () => {
  const geste = { id: 'edit', verbe: 'edit', sinon: 'Aucun modèle ne sait modifier une image.' };
  assert.equal(raisonDe(geste, 'image', null), '', 'pas encore dit : on ne grise pas');
  assert.equal(raisonDe(geste, 'image', { edit: ['image'] }), '');
  assert.equal(raisonDe(geste, 'image', { edit: [] }), geste.sinon);
  assert.equal(raisonDe(geste, 'image', { edit: [], engine: { edit: { image: 'Qwen' } } }), 'Les fichiers de Qwen sont là : il manque le moteur de génération.');
});

test('la forme d’une prise, avant que son fichier soit lu, et le titre d’une demande', () => {
  assert.deepEqual(formeDe({ mediaType: 'video', parameters: { width: 768, height: 512, frames: 121, fps: 24 } }), { media: 'video', largeur: 768, hauteur: 512, secondes: 121 / 24 });
  assert.deepEqual(formeDe({ parameters: { width: 10, height: 10 }, outputs: [{ width: 1344, height: 768 }] }), { media: 'image', largeur: 1344, hauteur: 768, secondes: null });
  assert.deepEqual(formeDe({ mediaType: 'object', parameters: {} }), { media: 'object', largeur: 1, hauteur: 1, secondes: null });
  assert.equal(titreDe(demande()), 'Créer une image');
  assert.equal(titreDe(demande({ call: appel('a', {}, 'create_video'), series: { total: 2 } })), 'Créer 2 vidéos');
  assert.equal(titreDe(demande({ tool: 'upscale' })), 'Upscale');
  assert.equal(titreDe(payante({ call: appel('a', {}, 'create_video') })), 'Créer une vidéo pour 0,42 $');
});

test('(0.6.456) pourquoi une prise a échoué, sans ce que le serveur ajoute quand la carte reste prise', () => {
  assert.equal(heldCause(`Mémoire épuisée. ${UNRELEASED} : 0.008 GiB`), 'Mémoire épuisée.');
  assert.equal(heldCause('  Plus de place.  '), 'Plus de place.');
  assert.equal(heldCause(undefined), '');
  assert.equal(madeHeld(`${UNRELEASED} : 0.008 GiB`), MADE_HELD);
  assert.equal(madeHeld(`Mémoire épuisée. ${UNRELEASED}`), '');
  assert.equal(madeHeld('Model restart failed'), '');
});

test('(0.6.209) la même pièce a le même mot partout, et chaque réglage un nom, jamais sa clé', async () => {
  const { PIECE_WORDS, PIECES } = await import('../public/pieces.mjs'),
    { settingName } = await import('../public/setting-names.mjs');
  assert.deepEqual(
    ['start_image', 'end_image', 'reference', 'source', 'prolong', 'follow', 'character'].map(cle => PIECE_WORDS[cle]),
    ['Début', 'Fin', 'Sujet', 'Image à modifier', 'À prolonger', 'À suivre', 'Personnage'],
  );
  assert.equal(PIECES.character.name, 'Personnage');
  assert.deepEqual(
    ['msr_strength', 'msr_frames', 'image_compression', 'audio', 'expandPrompt', 'fps', 'cfg', 'guidance_scale', 'start_strength', 'step_lora_strength', 'seed', 'subject', 'reference_subject'].map(settingName),
    ['Influence des sujets', 'Durée latente des sujets', 'Compression des images (CRF)', 'Son', 'Prompt enrichi', 'Images par seconde', 'Guidage', 'Guidage', 'Influence de l’image de début', 'Intensité du LoRA d’étapes', 'Seed', 'Qui remplacer', 'Qui dessiner'],
  );
  for (const cle of ['steps', 'denoise', 'end_strength', 'overlap_frames', 'tile', 'max_side', 'multiplier', 'shift', 'sparse_keep', 'scale', 'passes', 'attention', 'mode', 'color_correction', 'negative_prompt'])
    assert.notEqual(settingName(cle), cle, cle + ' a un nom');
});

/* ---------- le personnage, avant sa vidéo */

test('l’image d’un personnage à vérifier : « OK », « Autre image », « Annuler », et l’arrêt qui la retire', async t => {
  const { creations, attendue } = monter(t);
  for (const [mot, decision] of [
    ['OK', 'ok'],
    ['Autre image', 'again'],
    ['Annuler', 'cancel'],
  ]) {
    const fin = creations.verifierPersonnage({ talkId: 'c1', signal: new AbortController().signal });
    assert.equal(attendue().querySelector('.demande-titre').textContent, 'Ce personnage vous convient ?');
    leBouton(attendue(), mot).click();
    assert.deepEqual(await fin, { decision });
    assert.equal(attendue(), null);
  }
  const arret = new AbortController(),
    fin = creations.verifierPersonnage({ talkId: 'c1', signal: arret.signal });
  arret.abort(new Error('Arrêté'));
  await assert.rejects(fin, /Arrêté/);
  assert.equal(attendue(), null);
  await attendre();
});

test('montrée aussi au Studio : acceptée dans le Chat, elle s’y arrête comme acceptée ; refusée, non', async t => {
  const { ACCEPTEE } = await import('../public/creation-mots.mjs'),
    passer = horloge(t);
  for (const [bouton, acceptee] of [['Créer', true], ['Refuser', false]]) {
    const raisons = [],
      studio = {
        accepts: () => true,
        invalidate() {},
        followAgain() {},
        follow() {},
        settled() {},
        propose: (_request, signal) =>
          new Promise((_, rejeter) =>
            signal.addEventListener('abort', () => {
              raisons.push(signal.reason);
              rejeter(signal.reason);
            }),
          ),
      },
      { s, reponse, tour, attendue } = monter(t, { studio: () => studio, revenir: async () => {} });
    s.routes['tours/t1/reponse'] = () => (acceptee ? travail() : {});
    s.travail = travail();
    const fin = tour(reponse(), demande(), { fromStudio: true });
    await passer();
    leBouton(attendue(), bouton).click();
    await passer(600);
    await fin;
    assert.deepEqual(raisons.map(raison => raison === ACCEPTEE), [acceptee], bouton);
  }
});
