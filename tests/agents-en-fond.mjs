/**
 * Les agents en fond : vous avez parlé pendant qu'ils travaillaient, plus aucune réponse ne les attend. Leur ligne dans la bande
 * au-dessus de la saisie (public/chat/bande.mjs), avec les programmes ; leurs questions ; leur rapport arrivé plus tard dans la
 * conversation (public/chat/sous-agents.mjs) ; la question avant qu'Axolithe se ferme (public/chat/programmes.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bandeDuChat } from '../public/chat/bande.mjs';
import { phraseDe } from '../public/chat/demandes/accords.mjs';
import { programmesDuChat, questionDuDepart } from '../public/chat/programmes.mjs';
import { pasParti } from '../public/chat/remettre.mjs';
import { lireLeRapport, registreDesSousAgents, resultatDe } from '../public/chat/sous-agents.mjs';
import { estUnAvis, ouvreUnTour } from '../public/transcript.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const EN_FOND = id => `<task id="${id}" state="running">\nThe user wrote to you while this agent works.\n</task>`,
  FINI = (id, texte) => `<task id="${id}" state="completed">\n<task_result>\n${texte}\n</task_result>\n</task>`,
  ARRETE = id => `<task id="${id}" state="error">\n<task_error>\nThe user stopped this subagent.\n</task_error>\n</task>`;
const appel = (id, nom) => ({ id, type: 'function', function: { name: 'task', arguments: JSON.stringify({ description: nom, prompt: 'Lis.', subagent_type: 'explore' }) } });
const avis = content => ({ role: 'user', internal: true, content });
const fond = (appelId, nom, plus = {}) => ({ principale: 'p', appel: appelId, nom, genre: 'explore', reponse: 'r', ...plus });
/** Le tour d'un agent en fond, tel que le serveur le dit. */
const tour = (n, nom, plus = {}) => ({ id: `t${n}`, etat: 'modele', ms: 72_000, etapes: [], etape: { genre: 'lit', ms: 0, resume: `devis-${n}.pdf` }, fond: fond(`a${n}`, nom), ...plus });

/** La bande, ses agents et ses programmes. `reponses(route)` : ce que le serveur répond. */
function monde(t, { reponses = () => ({}) } = {}) {
  const { $, corps } = poserPage(t),
    appels = [],
    dits = [],
    ouverts = [],
    accords = [],
    ecouteurs = {};
  let heure = 0,
    battre = null,
    saisies = 0;
  const fil = { ecouter: (genre, rappel) => ((ecouteurs[genre] ??= []).push(rappel), () => {}) },
    dire = (genre, evenement, rang) => ecouteurs[genre]?.forEach(rappel => rappel(evenement, rang)),
    api = async (route, envoye) => {
      appels.push(envoye ? route + ' ' + JSON.stringify(envoye) : route);
      const dit = await reponses(route);
      return { json: async () => dit };
    },
    racine = $('programmes'),
    bande = bandeDuChat({ racine, saisir: () => saisies++, chaque: faire => ((battre = faire), () => (battre = null)) }),
    agents = registreDesSousAgents({ fil, api, bande, ouvrir: fiche => ouverts.push(fiche.conversationId), accorder: args => accords.push(args), notice: mots => dits.push(mots), now: () => heure, every: () => () => {} }),
    programmes = programmesDuChat({ bande, api, agents: () => agents.auDepart(), maintenant: () => heure });
  programmes.brancher(fil);
  agents.suivre('p');
  programmes.suivre('p', []);
  const lignes = () => racine.querySelectorAll('.programme');
  return {
    racine, corps, agents, programmes, appels, dits, ouverts, accords, dire, lignes,
    /** Ce que le fil dit du tour de l'agent `n`. */
    etat: (n, vue) => dire('tour', { quoi: 'etat', id: vue.id, conversationId: `c${n}`, etat: vue.etat, tour: vue }),
    avancer: ms => ((heure += ms), battre?.()),
    bat: () => battre !== null,
    saisies: () => saisies,
    textes: () => lignes().map(ligne => ['nom', 'dit', 'temps'].map(part => ligne.querySelector('.programme-' + part).textContent)),
    signes: () => lignes().map(ligne => ligne.querySelector('.programme-signe').children[0].getAttribute('aria-label')),
    carre: rangee => lignes()[rangee].querySelector('.programme-arret'),
    question: () => corps.querySelector('.question'),
  };
}
/** Une réponse d'Axolithe où un agent vient de partir. */
function partis(agents, noms) {
  const article = document.createElement('article'),
    view = { article, trace: { delegue() {} }, placer: bloc => article.append(bloc) };
  noms.forEach((nom, i) => agents.annonce({ view, talkId: 'p', evenement: { appel: `a${i + 1}`, conversation: `c${i + 1}`, nom, genre: 'explore' } }));
  return article;
}

test('attendu, sa ligne est dans la réponse ; en fond, dans la bande : une seule à la fois', t => {
  const { agents, racine, etat, textes, signes, avancer, bat } = monde(t),
    article = partis(agents, ['Devis Martin', 'Devis Lebrun']);
  etat(1, { ...tour(1, 'Devis Martin'), fond: undefined });
  assert.deepEqual([article.querySelectorAll('.sous-agent').length, racine.hidden, bat(), agents.enFond()], [2, true, false, false]);
  etat(1, tour(1, 'Devis Martin'));
  etat(2, tour(2, 'Devis Lebrun', { etape: null }));
  assert.equal(article.children.length, 0);
  assert.deepEqual(textes(), [['Devis Martin', 'Lit devis-1.pdf', '1 min 12'], ['Devis Lebrun', 'Pense', '1 min 12']]);
  assert.deepEqual([signes(), racine.hidden, agents.enFond()], [['En cours', 'En cours'], false, true]);
  avancer(3000);
  assert.equal(textes()[0][2], '1 min 15');
  // Il attend son tour : son temps reste, sans avancer.
  etat(1, tour(1, 'Devis Martin', { ms: 80_000, etape: { genre: 'attend', ms: 0, resume: 'son tour' } }));
  avancer(60_000);
  assert.deepEqual(textes()[0], ['Devis Martin', 'En attente de son tour', '1 min 20']);
  // Finis : la bande s'en va, l'horloge avec.
  etat(1, tour(1, 'Devis Martin', { etat: 'fini', texte: 'Lu.' }));
  etat(2, tour(2, 'Devis Lebrun', { etat: 'echec' }));
  assert.deepEqual([racine.hidden, bat(), agents.enFond()], [true, false, false]);
});

test('une page qui n’a pas vu partir l’agent lui donne sa ligne, dans la conversation qui l’a lancé seulement', t => {
  const { agents, etat, textes, racine } = monde(t);
  etat(1, tour(1, 'Devis Martin'));
  etat(2, tour(2, 'Ailleurs', { fond: fond('b1', 'Ailleurs', { principale: 'q' }) }));
  assert.deepEqual(textes().map(([nom]) => nom), ['Devis Martin']);
  agents.suivre('q');
  assert.deepEqual(textes().map(([nom]) => nom), ['Ailleurs']);
  agents.suivre('r');
  assert.equal(racine.hidden, true);
  assert.equal(agents.enFond(), true, 'le modèle travaille pour eux, où que l’on soit');
});

test('les agents puis les programmes, dans la même bande', t => {
  const { dire, etat, textes, lignes } = monde(t);
  dire('programme', { conversation: 'p', numero: 1, commande: 'npx serve .', etat: 'en-cours', derniere: 'prêt', adresse: null, depuis: new Date(0).toISOString() }, 1);
  etat(1, tour(1, 'Devis Martin'));
  assert.deepEqual(textes(), [['Devis Martin', 'Lit devis-1.pdf', '1 min 12'], ['npx serve .', 'prêt', '0 s']]);
  assert.deepEqual(lignes().map(ligne => ligne.querySelector('.programme-arret').getAttribute('aria-label')), ['Arrêter cet agent', 'Arrêter ce programme']);
});

test('un clic sur sa ligne ouvre sa conversation ; le carré l’arrête, sans l’ouvrir, et se grise jusqu’à sa fin', async t => {
  const { etat, lignes, carre, ouverts, appels, racine, saisies } = monde(t);
  etat(1, tour(1, 'Devis Martin'));
  const corps = lignes()[0].querySelector('.programme-corps');
  assert.equal(corps.getAttribute('aria-label'), 'Ouvrir le sous-agent Devis Martin, Lit devis-1.pdf');
  corps.click();
  assert.deepEqual([ouverts, appels], [['c1'], []]);
  carre(0).focus();
  carre(0).click();
  await attendre();
  carre(0).click();
  assert.deepEqual([appels, ouverts.length], [['tours/t1/arreter {}'], 1]);
  assert.deepEqual([carre(0).getAttribute('aria-disabled'), carre(0).dataset.tip], ['true', 'Arrêt en cours…']);
  etat(1, tour(1, 'Devis Martin', { etat: 'interrompu', fin: { arrete: true } }));
  await attendre();
  assert.deepEqual([racine.hidden, saisies()], [true, 1]);
});

test('son arrêt refusé se dit, et le carré sert encore', async t => {
  const { etat, carre, dits } = monde(t, { reponses: () => { throw new Error('Axolithe ne répond pas.'); } });
  etat(1, tour(1, 'Devis Martin'));
  carre(0).click();
  await attendre();
  assert.deepEqual([dits, carre(0).getAttribute('aria-disabled')], [['Axolithe ne répond pas.'], null]);
});

test('sa question se pose dans la conversation principale, à son nom, et s’en va avec lui', t => {
  const { etat, accords, textes, signes } = monde(t),
    demande = { kind: 'accord', id: 'd1', qui: 'Devis Martin', genre: 'commande', detail: 'npm test' };
  etat(1, tour(1, 'Devis Martin', { etat: 'attente', attente: demande, etape: { genre: 'attend', accord: true, ms: 0, resume: 'npm test' } }));
  assert.deepEqual(accords.at(-1), { tourId: 't1', talkId: 'p', demande: { ...demande, fond: true } });
  assert.deepEqual([textes()[0], signes()], [['Devis Martin', 'npm test', '1 min 12'], ['À vous']]);
  etat(1, tour(1, 'Devis Martin', { etat: 'effet' }));
  assert.deepEqual(accords.at(-1), { tourId: 't1', talkId: 'p', demande: null });
  etat(1, tour(1, 'Devis Martin', { etat: 'attente', attente: { kind: 'continuer', id: 'd2', qui: 'Devis Martin', reponses: 400 }, etape: { genre: 'attend', ms: 0, resume: '' } }));
  assert.equal(accords.at(-1).demande.id, 'd2');
  assert.equal(signes()[0], 'À vous');
  // Attendu, c'est la réponse principale qui pose la sienne : rien ne vient de lui.
  const combien = accords.length;
  etat(2, { ...tour(2, 'Devis Lebrun', { etat: 'attente', attente: demande }), fond: undefined });
  assert.equal(accords.length, combien);
});

test('« Continuer ? » : à son nom, avec son compte ; celui d’un agent coupé avec Axolithe garde ses mots', () => {
  assert.equal(phraseDe({ kind: 'continuer', id: 'd', reponses: 400, qui: 'Devis Martin' }), 'Demandé par « Devis Martin ». Axolithe a déjà répondu 400 fois dans ce message.');
  assert.equal(phraseDe({ kind: 'continuer', id: 'd', qui: 'Devis Martin' }), 'Le sous-agent « Devis Martin » attendait votre accord quand Axolithe s’est fermé.');
});

test('la page rechargée, ou rouverte : ceux en fond reviennent, où qu’ils soient, avec leurs questions', async t => {
  const demande = { kind: 'accord', id: 'd1', qui: 'Devis Martin', genre: 'commande', detail: 'npm test' };
  const { agents, textes, accords, appels } = monde(t, {
    reponses: route =>
      route === 'tours'
        ? { tours: [{ id: 'x', conversationId: 'z', racine: 'z', etat: 'modele' }, { id: 't1', conversationId: 'c1', racine: 'p', etat: 'attente', fond: fond('a1', 'Devis Martin') }] }
        : { sousAgents: [{ conversationId: 'c1', appel: 'a1', tour: tour(1, 'Devis Martin', { etat: 'attente', attente: demande }) }, { conversationId: 'c9', appel: 'inconnu', tour: null }] },
  });
  await agents.brancher(null);
  assert.deepEqual(appels, ['tours', 'sous-agents?conversation=p']);
  assert.deepEqual([textes().length, accords.at(-1)], [1, { tourId: 't1', talkId: 'p', demande: { ...demande, fond: true } }]);
});

test('le fil coupé puis revenu : un agent passé en fond ailleurs pendant ce temps a sa ligne', async t => {
  let tours = [];
  const { agents, textes } = monde(t, { reponses: route => (route === 'tours' ? { tours } : { sousAgents: [{ conversationId: 'c1', appel: 'a1', tour: tour(1, 'Devis Martin') }] }) }),
    trous = [];
  await agents.brancher({ ecouter: (genre, rappel) => genre === 'trou' && trous.push(rappel) });
  assert.equal(textes().length, 0);
  tours = [{ id: 't1', conversationId: 'c1', racine: 'p', etat: 'modele', fond: fond('a1', 'Devis Martin') }];
  for (const trou of trous) trou();
  await attendre();
  assert.deepEqual(textes().map(([nom]) => nom), ['Devis Martin']);
});

test('une relecture partie avant sa fin ne ramène pas sa ligne ; un agent que le serveur ne connaît plus n’en a plus', async t => {
  let rendre;
  const { agents, etat, racine, textes, dire } = monde(t, { reponses: () => new Promise(oui => (rendre = oui)) });
  etat(1, tour(1, 'Devis Martin'));
  let relue = agents.relire('p');
  etat(1, tour(1, 'Devis Martin', { etat: 'fini' }));
  rendre({ sousAgents: [{ conversationId: 'c1', appel: 'a1', tour: tour(1, 'Devis Martin') }] });
  await relue;
  assert.equal(racine.hidden, true);
  etat(2, tour(2, 'Devis Lebrun'));
  assert.equal(textes().length, 1);
  // Le fil coupé, le serveur relancé : relus.
  dire('trou', {});
  await attendre();
  rendre({ sousAgents: [{ conversationId: 'c2', appel: 'a2', tour: null }] });
  await attendre();
  assert.equal(racine.hidden, true);
});

test('le résultat « running » n’est ni un succès ni un échec : son tour, puis son rapport, disent ce qu’il devient', t => {
  const lu = lireLeRapport(EN_FOND('c1'));
  assert.deepEqual([lu.conversationId, lu.enFond, lu.fini, lu.erreur], ['c1', true, false, '']);
  const { agents, etat } = monde(t),
    article = document.createElement('article'),
    relire = content => agents.depuisLesAppels({ view: { article, placer: bloc => article.append(bloc) }, talkId: 'p', vivante: true, appels: [{ appel: appel('a1', 'Devis Martin'), resultat: { role: 'tool', tool_call_id: 'a1', content } }] }),
    dite = () => ['objet', 'bout'].map(part => agents.dansLaTrace('a1')[0].querySelector('.ligne-' + part).textContent);
  relire(EN_FOND('c1'));
  // La réponse se fait encore : sa ligne est dans la bande, pas dans le fil.
  assert.equal(article.children.length, 0);
  const dits = [{}, { etat: 'fini', texte: '8 940 €' }, { etat: 'echec', fin: { erreur: 'Panne.' } }, { etat: 'interrompu', fin: { arrete: true } }, { etat: 'interrompu', fin: {} }].map(plus => (etat(1, tour(1, 'Devis Martin', plus)), dite()));
  assert.deepEqual(dits, [['Lit devis-1.pdf', '1 min 12'], ['8 940 €', ''], ['Panne.', 'Échec'], ['Arrêté par vous', 'Arrêté'], ['', 'Interrompu']]);
  // Son rapport arrivé, relu dans la conversation : lui, même quand le serveur ne connaît plus son tour.
  relire(FINI('c1', 'Lu, 8 940 €.'));
  assert.equal(dite()[0], 'Lu, 8 940 €.');
});

test('son rapport se retrouve dans le message où il est arrivé, avec ceux des autres', () => {
  const taches = [appel('a1', 'Devis Martin'), appel('a2', 'Devis Lebrun'), appel('a3', 'Devis Toiture 44')],
    messages = [
      { role: 'user', content: 'Compare.' },
      { role: 'assistant', content: '', tool_calls: taches },
      ...taches.map(({ id }, i) => ({ role: 'tool', tool_call_id: id, content: EN_FOND(`c${i + 1}`) })),
      { role: 'user', content: 'HT ou TTC ?' },
      { role: 'assistant', content: 'Le HT…' },
    ],
    rapport = (liste, rang) => lireLeRapport(resultatDe(liste, taches[rang])?.content);
  assert.equal(rapport(messages, 0).enFond, true, 'pas encore arrivé');
  const lus = [...messages, { ...avis([FINI('c1', '8 940 €\ntout compris'), ARRETE('c2')].join('\n')), suite: true }, { role: 'assistant', content: 'Voici.' }];
  assert.deepEqual([rapport(lus, 0).resultat, rapport(lus, 1).arrete, rapport(lus, 2).enFond], ['8 940 €\ntout compris', true, true]);
  // Cité par l'utilisateur, ce n'est pas un rapport ; rendu à l'appel lui-même, il l'est.
  assert.equal(rapport([...messages, { role: 'user', content: FINI('c1', 'x') }], 0).enFond, true);
  assert.equal(rapport([messages[1], { role: 'tool', tool_call_id: 'a1', content: FINI('c1', 'Lu.') }], 0).resultat, 'Lu.');
  assert.equal(resultatDe(messages.slice(0, 2), taches[0]), null);
});

test('le message d’un rapport ouvre une réponse à part quand il a rappelé Axolithe, pas quand il est lu en pleine réponse', () => {
  const lu = avis(FINI('c1', 'Lu.'));
  assert.deepEqual([ouvreUnTour({ ...lu, suite: true }), ouvreUnTour(lu), ouvreUnTour({ role: 'user', content: 'Alors ?' })], [true, false, true]);
});

test('les trois avis d’Axolithe se reconnaissent, et ne cachent pas le message qui attend dans la saisie', () => {
  for (const dit of ['<axolithe_program>\nx', '<axolithe_reading number="1">\nx', FINI('c1', 'Lu.')]) {
    assert.ok(estUnAvis(avis(dit)), dit);
    assert.ok(!estUnAvis({ role: 'user', content: dit }) && !estUnAvis({ role: 'tool', content: dit }), dit);
    const vous = { role: 'user', content: 'Encore' },
      un = [{ role: 'user', content: 'Un' }, { role: 'assistant', content: 'Un.' }, avis(dit)];
    assert.equal(pasParti({ incomplete: true, messages: [...un, vous] }, un), vous);
  }
  assert.equal(estUnAvis(avis('Studio · Image : un phare')), false);
});

test('avant de fermer : le nom d’un agent, leur nombre, et les programmes avec eux', () => {
  const mots = (programmes, agents) => questionDuDepart(programmes, { agents })[1].mots,
    programme = { commande: 'npx serve .' };
  assert.equal(mots([], [{ nom: 'Devis Martin' }]), 'L’agent « Devis Martin » travaille encore : il s’arrêtera aussi.');
  assert.equal(mots([], [{ nom: 'a' }, { nom: 'b' }]), '2 agents travaillent encore : ils s’arrêteront aussi.');
  assert.equal(mots([programme], [{ nom: 'a' }, { nom: 'b' }]), '2 agents et 1 programme tournent encore : ils s’arrêteront aussi.');
});

test('avant de fermer : le serveur dit ceux qui travaillent encore ; une mise à jour les attend, elle ne les compte pas', async t => {
  let muet = false;
  const { programmes, question, etat } = monde(t, {
    reponses: route => {
      if (muet) throw new Error('non');
      return route === 'tours' ? { tours: [{ id: 't1', etat: 'modele', fond: fond('a1', 'Devis Martin') }, { id: 'x', etat: 'modele' }] } : { programmes: [] };
    },
  });
  const fermer = programmes.laisserPartir();
  await attendre();
  assert.equal(question().textContent, 'Fermer Axolithe ?L’agent « Devis Martin » travaille encore : il s’arrêtera aussi.AnnulerFermer');
  leBouton(question(), 'Annuler').click();
  assert.equal(await fermer, false);
  assert.equal(await programmes.laisserPartir({ redemarrer: true, acceptes: new Set() }), true);
  // Le serveur muet : ce que la page en sait.
  muet = true;
  etat(1, tour(1, 'Devis Lebrun'));
  const encore = programmes.laisserPartir();
  await attendre();
  assert.match(question().textContent, /« Devis Lebrun »/);
  leBouton(question(), 'Fermer').click();
  assert.equal(await encore, true);
});
