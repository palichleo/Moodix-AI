/** Un tour conduit par le serveur, montré par la page (public/tours.mjs) : ce que le fil dit, et ce qu'il en reste. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { objetDit } from '../public/chat/trace/etapes.mjs';
import { etapeDite, reprendreLeTour, tourParLeServeur, tourVivant, vueDuTourEnCours } from '../public/tours.mjs';

/** Le fil du serveur : `dire` envoie un événement du tour à la page. */
function fauxFil() {
  const ecoutes = new Map();
  return {
    ecouter(nom, faire) {
      ecoutes.set(nom, faire);
      return () => ecoutes.delete(nom);
    },
    dire: evenement => ecoutes.get('tour')?.({ id: 't1', conversationId: 'c1', ...evenement }),
    /** Des événements se sont perdus. */
    trou: () => ecoutes.get('trou')?.({}),
  };
}

/** Les lignes « Le modèle se charge » encore là, une par `modelLoading` montrée et pas arrêtée ; ce qui est dit à la trace. */
function page(plus = {}) {
  const lignes = new Set(),
    dits = [],
    trace = new Proxy({}, { get: (_, nom) => (...quoi) => void dits.push([nom, ...quoi]) });
  const modelLoading = () => {
    const ligne = {};
    return { show: () => lignes.add(ligne), stop: () => lignes.delete(ligne), fail() {} };
  };
  const vue = () => ({ trace, body: { replaceChildren() {} }, note: {}, article: {} });
  const ui = new Proxy(
    { modelLoading, assistantMessage: vue, shownHere: () => true, node: () => ({}), citedTakes: { show() {} }, contextMeter: { observe() {} }, ...plus },
    { get: (moi, nom) => moi[nom] ?? (() => undefined) },
  );
  return { lignes, modelLoading, ui, vue, dits };
}

async function tour(evenements, { signal = new AbortController().signal, vue: sienne, entre = () => {}, ...plus } = {}) {
  const fil = fauxFil(),
    { lignes, modelLoading, ui, vue: commune, dits } = page(plus),
    vue = sienne ?? commune,
    demandes = [],
    poses = [],
    api = async (route, body) => {
      demandes.push({ route, body });
      return { json: async () => ({ id: 't1' }) };
    },
    vues = [];
  const fini = tourParLeServeur({
    api,
    fil,
    ui,
    signal,
    talkId: 'c1',
    view: vue(),
    history: [],
    content: 'un chat qui vole',
    loading: modelLoading(),
    started: 0,
    poser: change => poses.push(change),
  }).catch(() => {});
  // Les événements se lisent un par un, dans l'ordre : le temps de les lire après chacun.
  const lire = () => new Promise(resolve => setTimeout(resolve, 5));
  await lire();
  for (const evenement of evenements) {
    fil.dire(evenement);
    await lire();
    vues.push(lignes.size);
    entre();
  }
  await fini;
  return { vues, reste: lignes.size, demandes, poses, dits };
}

const apres = { quoi: 'attend-modele', apres: true },
  fin = { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } };

test('après une création, le modèle qui revient se dit sur une seule ligne, retirée dès qu’il est là', async () => {
  // Le serveur le redit à chaque progrès du chargement : douze fois chez l'utilisateur, douze chronomètres sans fin.
  const { vues, reste } = await tour([...Array(12).fill(apres), { quoi: 'etat', etat: 'modele', tour: {} }, fin]);
  assert.deepEqual(vues.slice(0, 12), Array(12).fill(1));
  assert.equal(vues[12], 0);
  assert.equal(reste, 0);
});

test('le tour fini, échoué ou sans un mot de plus ne laisse aucune ligne de chargement', async () => {
  for (const suite of [
    [fin],
    [{ quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'non' } } }],
    [{ quoi: 'fin-discrete', nouvelle: true }, fin],
    [{ quoi: 'suite', note: '' }, fin],
  ]) {
    const { vues, reste } = await tour([apres, apres, ...suite]);
    assert.equal(vues[1], 1);
    assert.equal(vues[2], 0, JSON.stringify(suite[0]));
    assert.equal(reste, 0);
  }
});

test('une réponse redemandée sans réflexion le dit pendant qu’elle se refait ; un outil appelé, plus rien ne le dit', async () => {
  // Les notes du serveur (moodix-boucle, notes.rs, et `boucle-contexte-plein`).
  for (const note of ['Réflexion trop longue : Moodix AI répond sans réfléchir…', 'Réflexion qui tourne en rond : Moodix AI répond sans réfléchir…', 'Contexte plein : Moodix AI allège la conversation, puis recommence…']) {
    const sienne = { textContent: '' },
      dites = [],
      assistantMessage = () => ({ trace: new Proxy({}, { get: () => () => undefined }), body: { replaceChildren() {} }, note: sienne, article: {} });
    const { reste } = await tour([{ quoi: 'redemande', note }, { quoi: 'appel', demande: { kind: 'choice' } }, fin], {
      vue: assistantMessage,
      entre: () => dites.push(sienne.textContent),
      question: { poser: async () => {} },
    });
    assert.equal(reste, 0);
    assert.deepEqual(dites.slice(0, 2), [note, ''], note);
  }
});

test('un message déclenche un seul tour, même si le serveur échoue après le début de la réponse', async () => {
  for (const suite of [[fin], [{ quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'coupure' } } }]]) {
    const { demandes } = await tour([apres, ...suite]);
    assert.deepEqual(demandes.map(item => item.route), ['tours']);
    assert.equal(demandes[0].body.conversationId, 'c1');
    assert.deepEqual(demandes[0].body.message, { role: 'user', content: 'un chat qui vole' });
  }
});

test('(23/12) interrompue avant son premier mot : le serveur dit si le message revient à la saisie, ou s’il l’a gardé', async () => {
  for (const rendu of [true, false]) {
    const fil = fauxFil(),
      { modelLoading, ui, vue } = page(),
      arret = new AbortController(),
      fini = tourParLeServeur({ api: async () => ({ json: async () => ({ id: 't1' }) }), fil, ui, signal: arret.signal, talkId: 'c1', view: vue(), history: [], content: 'Cherche.', loading: modelLoading(), started: 0, poser() {} });
    await new Promise(resolve => setTimeout(resolve, 5));
    arret.abort();
    fil.dire({ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu', fin: { rendu } } });
    await assert.rejects(fini, erreur => erreur.name === 'AbortError' && erreur.fin.rendu === rendu);
  }
});

test('(24/12) arrêtée d’une autre fenêtre : interrompue, pas « la connexion » ; le serveur parti, si', async () => {
  for (const arrete of [true, false]) {
    const fil = fauxFil(),
      { modelLoading, ui, vue } = page(),
      fini = tourParLeServeur({ api: async () => ({ json: async () => ({ id: 't1' }) }), fil, ui, signal: new AbortController().signal, talkId: 'c1', view: vue(), history: [], content: 'Cherche.', loading: modelLoading(), started: 0, poser() {} });
    await new Promise(resolve => setTimeout(resolve, 5));
    fil.dire({ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu', fin: { arrete } } });
    await assert.rejects(fini, erreur => (arrete ? erreur.name === 'AbortError' && erreur.fin.arrete : /connexion/.test(erreur.message)));
  }
});

test('(23/12) une question attend pendant l’image : le tour finit sur elle sans un mot, son dernier bloc se tait', async () => {
  const blocs = [],
    livres = [];
  const { poses, demandes } = await tour([{ quoi: 'suite', note: '' }, { quoi: 'silence' }, fin], {
    assistantMessage: avant => (blocs.push(avant), { ...avant }),
    livres: dits => livres.push(dits),
  });
  // La question n'est pas posée au-dessus de l'image par ce tour : la suite la montre dessous (suivreLaSuite).
  assert.deepEqual([blocs.length, livres.length, demandes.length], [1, 0, 1]);
  const { view, complete, output } = poses.at(-1);
  assert.deepEqual([view.silent, complete, output], [true, true, '']);
});

test('« En attente » laisse place à la réponse dès que le modèle répond, pas avant', async () => {
  const contexte = { quoi: 'etat', etat: 'contexte', tour: {} },
    modele = { quoi: 'etat', etat: 'modele', tour: {} },
    attente = ({ poses }) => poses.filter(change => 'waitingForModel' in change).map(change => change.waitingForModel);
  assert.deepEqual(attente(await tour([contexte, fin])), []);
  assert.deepEqual(attente(await tour([contexte, modele, fin])), [false]);
});

test('la trace reçoit les étapes, le temps et les vitesses du serveur, et chaque pensée une seule fois', async () => {
  const etape = { genre: 'commande', ms: 0, resume: 'npm test', appel: 'a1' },
    morceau = (delta, plus = {}) => ({ quoi: 'morceau', morceau: { choices: [{ delta }], ...plus } }),
    { dits } = await tour([
      { quoi: 'etat', etat: 'modele', tour: { etapes: [], etape: null, ms: 40 } },
      morceau({ reasoning_content: 'Un phare.' }, { prompt_progress: { processed: 3, total: 9 } }),
      morceau({ content: 'Voici.' }, { timings: { predicted_per_second: 58 } }),
      { quoi: 'appel', demande: {} },
      { quoi: 'etat', etat: 'outil', tour: { etapes: [{ genre: 'pense' }], etape, ms: 900, vitesses: { lus: 1500, ecrits: 40 } } },
      { quoi: 'sortie', appel: 'a1', texte: 'ok 1' },
      { quoi: 'suite', note: '' },
      { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {}, etapes: [etape], bilan: { ms: 1200 } } },
    ]),
    de = (...noms) => dits.filter(([nom]) => noms.includes(nom));
  assert.deepEqual(de('montrer'), [['montrer', [], null, 40, undefined], ['montrer', [{ genre: 'pense' }], etape, 900, { lus: 1500, ecrits: 40 }]]);
  assert.deepEqual(de('vitesses'), [['vitesses', undefined, { processed: 3, total: 9 }], ['vitesses', { predicted_per_second: 58 }, undefined]]);
  assert.deepEqual(de('pense', 'reponse', 'sortie'), [['pense'], ['reponse'], ['sortie', 'a1', 'ok 1']]);
  // Son texte entier va à sa ligne quand elle finit, jamais deux fois.
  assert.deepEqual(de('penseeFinie'), [['penseeFinie', 'Un phare.']]);
  assert.deepEqual(de('finir', 'bilan'), [['finir', [etape]], ['bilan', { ms: 1200 }], ['finir']]);
});

test('un outil que le modèle écrit se montre aussitôt, sans toucher à ses mots ; sur un tour repris aussi', async () => {
  const etape = { genre: 'ecrit', ms: 0, resume: 'accueil.html', appel: 'a1' },
    enRoute = { quoi: 'etape', tour: { etat: 'modele', etapes: [{ genre: 'pense' }], etape, ms: 900 } },
    attendu = ['montrer', [{ genre: 'pense' }], etape, 900, undefined],
    { dits } = await tour([
      { quoi: 'etat', etat: 'modele', tour: { etapes: [], etape: null, ms: 40 } },
      { quoi: 'morceau', morceau: { choices: [{ delta: { reasoning_content: 'Une page.' } }] } },
      enRoute,
      { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {}, etapes: [], bilan: { ms: 1200 } } },
    ]);
  assert.deepEqual(dits.filter(([nom]) => nom === 'montrer').at(-1), attendu);
  const suite = await repris('modele', async ({ fil }) => {
    fil.dire(enRoute);
    fil.dire({ quoi: 'etat', etat: 'fini', tour: { id: 't1', etat: 'fini', texte: '', fin: {}, etapes: [] } });
  });
  assert.deepEqual(suite.dits.filter(([nom]) => nom === 'montrer').at(-1), attendu);
});

test('quelle que soit sa fin, plus rien ne vit sur la ligne de la réponse', async () => {
  for (const suite of [
    [{ quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'non' } } }],
    [{ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu' } }],
  ]) {
    const { dits } = await tour([{ quoi: 'morceau', morceau: { choices: [{ delta: { reasoning_content: 'Un mot.' } }] } }, ...suite]);
    assert.deepEqual(dits.slice(-2), [['penseeFinie', 'Un mot.'], ['finir']]);
  }
});

/** Un tour repris (la page rechargée) : ce que la page a demandé au serveur, et ce que `relire` a reçu. */
async function repris(etatDuServeur, faire = async () => {}) {
  const fil = fauxFil(),
    { ui, dits } = page(),
    demandes = [],
    relus = [],
    ordre = [],
    controleur = new AbortController(),
    api = async route => {
      demandes.push(route);
      const vivant = { tour: { id: 't1', etat: 'modele' } },
        corps = route === 'tours?conversation=c1' ? vivant : { etat: etatDuServeur };
      return { json: async () => corps };
    };
  const tour = await tourVivant(api, 'c1');
  const fini = reprendreLeTour({
    api,
    fil,
    ui,
    conversationId: 'c1',
    tour,
    signal: controleur.signal,
    debut: () => ordre.push('debut'),
    fin: () => ordre.push('fin'),
    relire: async (id, dit) => {
      ordre.push('relire');
      relus.push({ id, ...dit });
    },
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  await faire({ fil, controleur });
  await fini;
  return { demandes, relus, ordre, dits };
}

test('« Interrompre » sur un tour repris l’arrête au serveur, et la page le dit arrêté ici', async () => {
  const { demandes, relus, ordre } = await repris('modele', async ({ fil, controleur }) => {
    controleur.abort();
    await new Promise(resolve => setTimeout(resolve, 5));
    fil.dire({ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu', fin: {} } });
  });
  assert.ok(demandes.includes('tours/t1/arreter'));
  assert.ok(!demandes.includes('tools/cancel'));
  assert.deepEqual(relus, [{ id: 'c1', arrete: true, fin: { etat: 'interrompu' } }]);
  assert.deepEqual(ordre, ['debut', 'fin', 'relire']);
});

test('un tour repris fini avant que la page n’écoute est relu à sa fin, sans rester occupé', async () => {
  const { demandes, relus } = await repris('fini');
  assert.ok(demandes.includes('tours/t1'));
  assert.deepEqual(relus, [{ id: 'c1', arrete: false, fin: { etat: 'fini' } }]);
});

test('un tour repris continue dans la réponse où ce qu’il a déjà fait est dessiné, sans second en-tête', async () => {
  const messages = [
      { role: 'user', content: 'Avant.' },
      { role: 'assistant', content: 'Réponse d’avant.' },
      { role: 'user', content: 'Lance.' },
      { role: 'assistant', content: 'Je lance.', tool_calls: [] },
      { role: 'tool', content: 'ok' },
      { role: 'user', internal: true, content: 'Copies.' },
      { role: 'assistant', content: 'Encore.', tool_calls: [] },
    ],
    vues = new Map([[1, 'avant'], [3, 'premiere'], [6, 'derniere']]);
  assert.equal(vueDuTourEnCours(vues, messages), 'derniere');
  // Rien d'écrit encore dans ce tour : une réponse neuve, jamais celle d'avant.
  assert.equal(vueDuTourEnCours(new Map([[1, 'avant']]), messages.slice(0, 3)), null);
  assert.equal(vueDuTourEnCours(null, undefined), null);
  // La suite d'une création commence son tour par une note : la réponse d'avant n'est pas la sienne ; une autre note, si.
  const suite = plus => [{ role: 'user', content: 'Une image, puis sa vidéo.' }, { role: 'assistant', content: 'Oui.' }, { role: 'user', internal: true, content: '…', ...plus }];
  assert.equal(vueDuTourEnCours(new Map([[1, 'avant']]), suite({ suite: true })), null);
  assert.equal(vueDuTourEnCours(new Map([[1, 'avant']]), suite({})), 'avant');
  const fil = fauxFil(),
    { ui, vue } = page(),
    parents = [];
  const fini = reprendreLeTour({
    api: async () => ({ json: async () => ({ etat: 'modele' }) }),
    fil,
    ui: new Proxy(ui, { get: (moi, nom) => (nom === 'assistantMessage' ? parent => (parents.push(parent), vue()) : moi[nom]) }),
    conversationId: 'c1',
    tour: { id: 't1', etat: 'modele' },
    vue: 'derniere',
    debut() {},
    fin() {},
    relire: async () => {},
  });
  fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
  await fini;
  assert.deepEqual(parents, ['derniere']);
});

test('une réponse redemandée pendant qu’on suit son tour repris : la nouvelle seule, pas l’ancienne devant elle', async () => {
  const fil = fauxFil(),
    textes = [],
    { ui } = page({ renderText: (_, texte) => textes.push(texte) }),
    morceau = content => fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content } }] } });
  const fini = reprendreLeTour({
    api: async () => ({ json: async () => ({ etat: 'modele' }) }),
    fil,
    ui,
    conversationId: 'c1',
    tour: { id: 't1', etat: 'modele' },
    debut() {},
    fin() {},
    relire: async () => {},
  });
  morceau('Coupée.');
  fil.dire({ quoi: 'redemande', note: 'Réponse redemandée.' });
  morceau('Entière.');
  fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
  await fini;
  assert.equal(textes.at(-1), 'Entière.');
});

test('la note d’une réponse redemandée s’en va dès qu’un outil est appelé, sur un tour repris aussi', async () => {
  const plein = 'Contexte plein : Moodix AI allège la conversation, puis recommence…';
  // Redemandée pendant que la page suit, ou avant qu'elle ne soit rechargée.
  for (const avant of [false, true]) {
    const fil = fauxFil(),
      { ui, vue } = page(),
      sienne = { ...vue(), note: { textContent: '' } },
      dites = [];
    const fini = reprendreLeTour({
      api: async () => ({ json: async () => ({ etat: 'modele' }) }),
      fil,
      ui: new Proxy(ui, { get: (moi, nom) => (nom === 'assistantMessage' ? () => sienne : moi[nom]) }),
      conversationId: 'c1',
      tour: { id: 't1', etat: 'modele', ...(avant ? { note: plein } : {}) },
      debut() {},
      fin() {},
      relire: async () => {},
    });
    if (!avant) fil.dire({ quoi: 'redemande', note: plein });
    dites.push(sienne.note.textContent);
    fil.dire({ quoi: 'appel', demande: {} });
    dites.push(sienne.note.textContent);
    fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
    await fini;
    assert.deepEqual(dites, [plein, '']);
  }
});

test('un tour fini pendant que des événements manquaient : sa réponse entière et ses étapes, pas ce qu’on en avait lu', async () => {
  const fil = fauxFil(),
    textes = [],
    poses = [],
    { modelLoading, ui, vue, dits } = page({ renderText: (_, texte) => textes.push(texte) }),
    fait = { id: 't1', etat: 'fini', texte: 'Le titre est lisible.', raisonnement: '', etapes: [{ genre: 'lit' }], bilan: { ms: 900 }, fin: {} };
  const fini = tourParLeServeur({
    api: async () => ({ json: async () => fait }),
    fil,
    ui,
    signal: new AbortController().signal,
    talkId: 'c1',
    view: vue(),
    history: [],
    content: 'Le titre ?',
    loading: modelLoading(),
    started: 0,
    poser: change => poses.push(change),
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content: 'Le titre' } }] } });
  fil.trou();
  await fini;
  assert.equal(textes.at(-1), 'Le titre est lisible.');
  assert.equal(poses.findLast(pose => 'complete' in pose).complete, true);
  assert.deepEqual(dits.filter(([nom]) => ['finir', 'bilan'].includes(nom)).slice(0, 2), [['finir', [{ genre: 'lit' }]], ['bilan', { ms: 900 }]]);
});

test('un tour repris dessine ses mots par paquets, sans en perdre, et dit que le modèle se charge', async () => {
  const fil = fauxFil(),
    textes = [],
    { lignes, ui } = page({ renderText: (_, texte) => textes.push(texte) }),
    fini = reprendreLeTour({
      api: async () => ({ json: async () => ({ etat: 'contexte' }) }),
      fil,
      ui,
      conversationId: 'c1',
      tour: { id: 't1', etat: 'contexte' },
      debut() {},
      fin() {},
      relire: async () => {},
    });
  fil.dire({ quoi: 'attend-modele' });
  assert.equal(lignes.size, 1);
  fil.dire({ quoi: 'etat', etat: 'modele', tour: {} });
  assert.equal(lignes.size, 0);
  for (let rang = 0; rang < 500; rang++) fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content: 'mot ' } }] } });
  assert.ok(textes.length < 100, String(textes.length));
  fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
  await fini;
  assert.equal(textes.at(-1), 'mot '.repeat(500));
  assert.equal(lignes.size, 0);
});

test('page cachée, les mots reçus se dessinent une fois par seconde au plus ; à la fin, ils y sont tous', async t => {
  t.after(() => delete globalThis.document);
  globalThis.document = { hidden: true };
  let maintenant = 5000;
  t.mock.method(performance, 'now', () => maintenant);
  const dessins = async cachee => {
    globalThis.document.hidden = cachee;
    const fil = fauxFil(),
      textes = [],
      { ui } = page({ renderText: (_, texte) => textes.push(texte) }),
      fini = reprendreLeTour({ api: async () => ({ json: async () => ({ etat: 'modele' }) }), fil, ui, conversationId: 'c1', tour: { id: 't1', etat: 'modele' }, debut() {}, fin() {}, relire: async () => {} });
    for (let rang = 0; rang < 400; rang++, maintenant += 10) fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content: 'mot ' } }] } });
    const pendant = textes.length;
    fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
    await fini;
    assert.equal(textes.at(-1), 'mot '.repeat(400));
    return pendant;
  };
  const vue = await dessins(false),
    cachee = await dessins(true);
  assert.ok(vue > 60, `${vue} dessins`);
  assert.ok(cachee > 0 && cachee < 5, `${cachee} dessins, page cachée`);
});

test('un tour fini ou un serveur muet ne se reprend pas', async () => {
  const repond = corps => async () => ({ json: async () => corps });
  assert.equal(await tourVivant(repond({ tour: { id: 't1', etat: 'fini' } }), 'c1'), null);
  assert.equal(await tourVivant(repond({ tour: null }), 'c1'), null);
  assert.equal(
    await tourVivant(async () => {
      throw new Error('coupé');
    }, 'c1'),
    null,
  );
  const vivant = { id: 't1', etat: 'attente' };
  assert.deepEqual(await tourVivant(repond({ tour: vivant }), 'c1'), vivant);
});

test('la réponse dit qu’elle attend « votre accord » quand le tour en attend un, et seulement alors', () => {
  const attend = { etat: 'attente', attente: { kind: 'accord' }, etape: { genre: 'attend', ms: 1200, resume: 'npm test' } },
    dite = traits => objetDit(etapeDite(traits));
  assert.equal(dite(attend), 'votre accord · npm test');
  // Une question sur des prises attend « votre réponse ».
  assert.equal(dite({ ...attend, attente: { kind: 'remarks' } }), 'votre réponse · npm test');
  assert.equal(etapeDite({ etat: 'modele', etape: null }), null);
  // Une réponse qui attend sa place n'attend rien de vous ; un sous-agent dont la demande vous est posée, si.
  assert.equal(dite({ etat: 'modele', etape: { genre: 'attend', ms: 9, resume: 'son tour' } }), 'son tour');
  assert.equal(dite({ etat: 'effet', etape: { genre: 'attend', ms: 9, resume: 'npm test', accord: true } }), 'votre accord · npm test');
});

const QUESTION = { quoi: 'appel', demande: { kind: 'choice', question: 'Laquelle ?', takes: [4, 1] } },
  dansLEtat = etat => ({ quoi: 'etat', etat, tour: { etat } });

test('une question sur vos prises attend votre réponse, puis la rend au tour', async () => {
  const posees = [];
  const { demandes } = await tour([QUESTION, dansLEtat('attente'), dansLEtat('outil'), fin], {
    askTakes: async ({ request, tourId, talkId, signal }) => {
      posees.push([request.question, tourId, talkId, signal.aborted]);
      return { status: 'chosen', take: 4 };
    },
  });
  assert.deepEqual(posees, [['Laquelle ?', 't1', 'c1', false]]);
  assert.deepEqual(demandes.slice(1), [{ route: 'tours/t1/reponse', body: { said: { status: 'chosen', take: 4 } } }]);
});

test('une question répondue ailleurs, ou dont le tour s’arrête, se retire sans rien envoyer', async () => {
  for (const suite of [
    // (Ce que le tour faisait avant de la poser ne la retire pas : seulement ce qui vient après son attente.)
    [dansLEtat('outil'), dansLEtat('attente'), dansLEtat('outil'), fin],
    [dansLEtat('attente'), { quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'coupé' } } }],
  ]) {
    let encore = null;
    const { demandes } = await tour([QUESTION, ...suite], {
      askTakes: ({ signal }) =>
        new Promise(dire => {
          encore = 0;
          signal.addEventListener('abort', () => dire(null), { once: true });
          setTimeout(() => (encore = signal.aborted ? 0 : 1), 7);
        }),
    });
    assert.notEqual(encore, null);
    assert.deepEqual(demandes.map(item => item.route), ['tours']);
  }
});

/** Une demande que personne ne répond ici : `signaux` prend ce que la page en apprend ; elle finit avec le tour. */
const creationSansReponse = signaux => ({ request, quitter, prise }) => {
  Object.assign(signaux, prise(request), { quitter });
  return new Promise(rendre => quitter.addEventListener('abort', () => rendre({}), { once: true }));
};
const PHARE = { requestId: 'r1', call: { id: 'a1' } },
  PROPOSITION = { quoi: 'proposition', demande: PHARE };
/** `promesse`, ou « bloqué » si elle ne vient pas. (Trente secondes : sur un ordinateur chargé, chaque tour de la page peut attendre.) */
const vite = async promesse => {
  let garde;
  const bloque = new Promise(dire => (garde = setTimeout(() => dire('bloqué'), 30000)));
  return Promise.race([promesse, bloque]).finally(() => clearTimeout(garde));
};

test('(22/12) un message écrit pendant « Créer » : le tour finit sans la réponse, et la page aussi', async () => {
  // La fin du tour attendait derrière la demande, et la demande attendait la fin du tour : « Arrêter » sans fin.
  const signaux = {},
    rendu = await vite(
      tour([PROPOSITION, dansLEtat('attente'), { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: { erreur: 'refusée' } } }], {
        creation: creationSansReponse(signaux),
      }),
    );
  assert.notEqual(rendu, 'bloqué');
  assert.equal(signaux.quitter.reason.erreur, 'refusée', 'elle sait comment il a fini');
  assert.deepEqual([signaux.acceptee.aborted, signaux.rangee.aborted], [false, false]);
});

test('(22/12) acceptée d’une autre fenêtre, une création se sait acceptée ici, et rangée quand elle attend derrière une autre', async () => {
  const dite = async (...etats) => {
    const signaux = {},
      suivis = etats.map(([etat, creation]) => ({ quoi: 'etat', etat, tour: { etat, creation } }));
    // Lue avant que le tour ne le dise, ou après (une autre demande la retenait).
    await vite(tour([PROPOSITION, dansLEtat('attente'), ...suivis, fin], { creation: creationSansReponse(signaux) }));
    return [signaux.acceptee.aborted, signaux.rangee.aborted];
  };
  assert.deepEqual(await dite(['effet', PHARE]), [true, false]);
  assert.deepEqual(await dite(['file', PHARE]), [true, true]);
  assert.deepEqual(await dite(['effet', { call: { id: 'une autre' } }]), [false, false]);
});

test('(22/12) une question que le tour n’attend plus se retire à sa fin, même quand son attente était passée avant qu’elle ne se pose', async () => {
  // Les deux arrivent d'un seul coup : l'attente se lit avant que la question ne soit posée.
  const fil = fauxFil(),
    { modelLoading, ui, vue } = page({
      askTakes: ({ signal }) => new Promise(dire => signal.addEventListener('abort', () => dire(null), { once: true })),
    }),
    laisser = () => new Promise(resolve => setTimeout(resolve, 5)),
    fini = tourParLeServeur({
      api: async () => ({ json: async () => ({ id: 't1' }) }),
      fil,
      ui,
      signal: new AbortController().signal,
      talkId: 'c1',
      view: vue(),
      history: [],
      content: 'Laquelle ?',
      loading: modelLoading(),
      started: 0,
      poser() {},
    });
  await laisser();
  fil.dire(QUESTION);
  fil.dire(dansLEtat('attente'));
  await laisser();
  fil.dire(fin);
  assert.notEqual(await vite(fini), 'bloqué');
});

test('(22/12) une réponse demandée d’une autre fenêtre s’y fait déjà : le message attend, la page ne la prend pas pour la sienne', async () => {
  const fil = fauxFil(),
    { modelLoading, ui, vue } = page(),
    creations = [],
    arrivee = { id: 7, conversationId: 'c1' };
  ui.creation = () => creations.push('demandée');
  const fini = tourParLeServeur({
    api: async () => ({ json: async () => ({ enAttente: arrivee }) }),
    fil,
    ui,
    signal: new AbortController().signal,
    talkId: 'c1',
    view: vue(),
    history: [],
    content: 'Et la nuit ?',
    loading: modelLoading(),
    started: 0,
    poser() {},
  });
  await assert.rejects(fini, erreur => erreur.enAttente === arrivee);
  fil.dire(PROPOSITION);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(creations, []);
});

test('(22/12) sans historique, le message part avec la conversation que la page est seule à avoir', async () => {
  const messages = [{ role: 'user', content: 'Je m’appelle Zoé.' }, { role: 'assistant', content: 'Bonjour Zoé.' }];
  for (const [donnes, attendus] of [[{ messages }, messages], [{}, undefined]]) {
    const demandes = [],
      fil = fauxFil(),
      { modelLoading, ui, vue } = page(),
      fini = tourParLeServeur({
        api: async (route, body) => (demandes.push(body), { json: async () => ({ id: 't1' }) }),
        fil,
        ui,
        signal: new AbortController().signal,
        talkId: 'c1',
        view: vue(),
        history: [],
        content: 'Comment je m’appelle ?',
        loading: modelLoading(),
        started: 0,
        poser() {},
        ...donnes,
      });
    await new Promise(resolve => setTimeout(resolve, 5));
    fil.dire(fin);
    await fini;
    assert.deepEqual(demandes[0].messages, attendus);
  }
});

test('un tour repris à qui des événements ont manqué : ses mots entiers, ses étapes, et la question posée entre-temps', async () => {
  const fil = fauxFil(),
    textes = [],
    questions = [],
    envois = [],
    laisser = () => new Promise(resolve => setTimeout(resolve, 5)),
    { ui, dits } = page({
      renderText: (_, texte) => textes.push(texte),
      askTakes: async ({ request }) => (questions.push(request.call.id), { status: 'chosen', take: 2 }),
    });
  let vue = { etat: 'modele', texte: 'Le titre' };
  const fini = reprendreLeTour({
    api: async (route, body) => {
      if (body) envois.push([route, body]);
      return { json: async () => vue };
    },
    fil,
    ui,
    conversationId: 'c1',
    tour: { id: 't1', ...vue },
    debut() {},
    fin() {},
    relire: async () => {},
  });
  await laisser();
  fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content: ' lisible' } }] } });
  vue = { etat: 'modele', texte: 'Le titre est lisible', etapes: [{ genre: 'lit' }], ms: 900 };
  fil.trou();
  await laisser();
  assert.equal(textes.at(-1), 'Le titre est lisible');
  assert.deepEqual(dits.findLast(([nom]) => nom === 'montrer'), ['montrer', [{ genre: 'lit' }], null, 900, undefined]);
  // Les mots arrivés pendant qu'elle le relisait restent.
  fil.trou();
  fil.dire({ quoi: 'morceau', morceau: { choices: [{ delta: { content: ', et grand.' } }] } });
  await laisser();
  assert.equal(textes.at(-1), 'Le titre est lisible, et grand.');
  // Posée une seule fois, et sa réponse rendue au tour.
  vue = { etat: 'attente', texte: '', attente: { kind: 'choice', question: 'Laquelle ?', takes: [1, 2], call: { id: 'a7' } } };
  for (let fois = 0; fois < 2; fois++) {
    fil.trou();
    await laisser();
  }
  assert.deepEqual(questions, ['a7']);
  assert.deepEqual(envois, [['tours/t1/reponse', { said: { status: 'chosen', take: 2 } }]]);
  fil.dire(fin);
  await fini;
});

test('une question posée pendant que des événements manquaient est montrée par la page qui a envoyé le message', async () => {
  const fil = fauxFil(),
    questions = [],
    laisser = () => new Promise(resolve => setTimeout(resolve, 5)),
    { modelLoading, ui, vue } = page({
      askTakes: async ({ request }) => (questions.push(request.call.id), { status: 'chosen', take: 2 }),
    }),
    demande = { ...QUESTION.demande, call: { id: 'a7' } };
  const fini = tourParLeServeur({
    api: async () => ({ json: async () => ({ id: 't1', etat: 'attente', texte: 'Un choix.', attente: demande }) }),
    fil,
    ui,
    signal: new AbortController().signal,
    talkId: 'c1',
    view: vue(),
    history: [],
    content: 'Anime la meilleure',
    loading: modelLoading(),
    started: 0,
    poser() {},
  });
  await laisser();
  for (let fois = 0; fois < 2; fois++) {
    fil.trou();
    await laisser();
  }
  assert.deepEqual(questions, ['a7']);
  fil.dire(fin);
  await fini;
});

test('une création qui attend derrière une autre (`file`), la page rechargée : sa carte suivie, rien de redemandé, le ■ la coupe', async () => {
  const fil = fauxFil(),
    { ui } = page(),
    suivies = [],
    demandees = [],
    controleur = new AbortController(),
    sienne = { requestId: 'r', call: { id: 'a' }, cadre: { media: 'image' } };
  Object.assign(ui, { suivre: args => suivies.push(args), creation: args => demandees.push(args) });
  const tour = { id: 't1', etat: 'file', attente: null, creation: sienne, etape: { genre: 'attend', resume: 'la fin de la création', ms: 1 } };
  const fini = reprendreLeTour({
    api: async () => ({ json: async () => tour }),
    fil,
    ui,
    conversationId: 'c1',
    tour,
    signal: controleur.signal,
    debut() {},
    fin() {},
    relire: async () => {},
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(etapeDite(tour), tour.etape, 'elle n’attend pas votre réponse');
  assert.deepEqual([suivies.length, demandees.length, suivies[0].request], [1, 0, sienne]);
  controleur.abort();
  assert.equal(suivies[0].signal.aborted, true);
  fil.dire({ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu' } });
  await fini;
});
