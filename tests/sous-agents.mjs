/**
 * Les sous-agents d'Axolithe : leur ligne dans la réponse puis dans sa trace (public/chat/sous-agents.mjs), leur
 * conversation dans l'onglet de la principale (public/chat/vue-sous-agent.mjs), le fil qui les annonce (public/tours.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARRETE_PAR_VOUS,
  COUPE,
  argumentsDuSousAgent,
  estUnSousAgent,
  etatDuSousAgent,
  ligneDuSousAgent,
  lireLeRapport,
  registreDesSousAgents,
} from '../public/chat/sous-agents.mjs';
import { ARRETER, DEBUT, FINI, MEME_MODELE, SAISIE, TEXTE_SEUL, consigneDe, vueSousAgent } from '../public/chat/vue-sous-agent.mjs';
import { reprendreLeTour } from '../public/tours.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const element = (balise, classe = '', texte = '') => Object.assign(document.createElement(balise), { className: classe, textContent: texte });
/** Une réponse d'Axolithe comme app.js la donne : `placer` pose une ligne là où elle en est. */
function reponse() {
  const article = element('article', 'message assistant'),
    delegues = [];
  return { article, body: element('div', 'message-body'), delegues, trace: { delegue: appel => delegues.push(appel) }, placer: bloc => article.append(bloc) };
}
/** Le fil des événements : `dire(genre, evenement)` les donne à ceux qui écoutent. */
function fauxFil() {
  const ecouteurs = {};
  return {
    ecouter(genre, ecouteur) {
      (ecouteurs[genre] ??= []).push(ecouteur);
      return () => (ecouteurs[genre] = ecouteurs[genre].filter(autre => autre !== ecouteur));
    },
    dire(genre, evenement) {
      for (const ecouteur of ecouteurs[genre] ?? []) ecouteur(evenement);
    },
    etat(conversationId, etat, tour = {}) {
      this.dire('tour', { quoi: 'etat', conversationId, etat, tour });
    },
  };
}
const appelTask = (id, description, extra = {}) => ({
  id,
  type: 'function',
  function: { name: 'task', arguments: JSON.stringify({ description, prompt: `Consigne de ${description}`, subagent_type: 'general', ...extra }) },
});
const rapport = (conversation, etat, texte, messages = []) =>
  `<task id="${conversation}" state="${etat}">\n` +
  (messages.length ? `<task_messages>\n${messages.join('\n\n')}\n</task_messages>\n` : '') +
  (etat === 'completed' ? `<task_result>\n${texte}\n</task_result>\n` : `<task_error>\n${texte}\n</task_error>\n`) +
  '</task>';
/** Un sous-agent qui part, comme le fil l'annonce. */
const annonce = (registre, view, appel, conversation, nom, talkId = 'p') => registre.annonce({ view, talkId, evenement: { quoi: 'sous-agent', appel, conversation, nom, genre: 'explore' } });
/** Ce que dit une ligne : son signe, son nom, ce qu'il fait, son bout. */
const dite = ligne => [
  ligne.querySelector('.ligne-signe').children[0].getAttribute('aria-label'),
  ...['verbe', 'objet', 'bout'].map(part => ligne.querySelector('.ligne-' + part).textContent),
];
const lignes = zone => zone.querySelectorAll('.sous-agent');

test('la ligne d’un sous-agent dit l’outil qu’il est en train d’écrire', t => {
  poserPage(t);
  const fil = fauxFil(),
    view = reponse(),
    registre = registreDesSousAgents({ fil, every: () => () => {} });
  annonce(registre, view, 'a1', 's1', 'La page');
  fil.etat('s1', 'modele', { etapes: [], etape: null });
  fil.dire('tour', { quoi: 'etape', conversationId: 's1', tour: { etat: 'modele', etapes: [], etape: { genre: 'ecrit', ms: 0, resume: 'accueil.html' } } });
  assert.equal(dite(lignes(view.article)[0])[2], 'Écrit accueil.html');
});

test('chaque état d’un sous-agent : ce que dit son tour, son rapport, ou la demande posée à son nom', () => {
  const tour = (etat, extra = {}) => ({ id: 't', etat, ...extra }),
    etat = traits => etatDuSousAgent(traits).etat;
  for (const quoi of ['recu', 'contexte', 'modele', 'outil', 'effet']) assert.deepEqual(etatDuSousAgent({ tour: tour(quoi) }), { etat: 'travaille', bulle: 'Travaille' }, quoi);
  // Il attend son tour derrière une autre réponse, ou une création.
  assert.deepEqual(etatDuSousAgent({ tour: tour('contexte', { etape: { genre: 'attend', resume: 'son tour' } }) }), { etat: 'son-tour', bulle: 'En attente de son tour' });
  assert.deepEqual(etatDuSousAgent({ tour: tour('effet', { etape: { genre: 'attend', resume: 'la fin de la création' } }) }), { etat: 'son-tour', bulle: 'En attente de la fin de la création' });
  // Il vous attend : la conversation principale pose la demande à son nom, ou son étape le dit.
  assert.deepEqual(etatDuSousAgent({ tour: tour('outil'), accord: true }), { etat: 'accord', bulle: 'Attend votre accord' });
  assert.equal(etat({ tour: tour('effet', { etape: { genre: 'attend', resume: 'npm test', accord: true } }) }), 'accord');
  assert.deepEqual(['fini', 'interrompu', 'echec'].map(quoi => etat({ tour: tour(quoi) })), ['fini', 'arrete', 'echec']);
  // Relu dans le résultat de son appel, qui l'emporte sur un tour d'avant.
  const relu = (quoi, texte) => etat({ rapport: lireLeRapport(rapport('c1', quoi, texte)), tour: tour('modele') });
  assert.deepEqual([relu('completed', 'Tout passe.'), relu('error', ARRETE_PAR_VOUS), relu('error', COUPE), relu('error', 'Outil inconnu.')], ['fini', 'arrete', 'interrompu', 'echec']);
  // Ni tour ni rapport : il vient d'être lancé, ou un redémarrage l'a interrompu.
  assert.deepEqual([etat({ vivante: true }), etat({})], ['travaille', 'interrompu']);
});

test('sa ligne : ce qu’il fait, ce qu’il demande, les premiers mots de son rapport, ou son erreur', () => {
  const ligne = (traits, plus = {}) => {
    const { signe, objet, bout, fort, bulle } = ligneDuSousAgent(etatDuSousAgent({ ...traits, ...plus }), { ...traits, ...plus });
    return [signe, objet, bout, fort, bulle];
  };
  const travaille = etape => ligne({ tour: { etat: 'outil', etape } }, { ms: 12_000 });
  assert.deepEqual(travaille({ genre: 'commande', ms: 1, resume: 'npm test' }), ['en-cours', 'Lance npm test', '12 s', false, '']);
  assert.deepEqual(travaille({ genre: 'lit', ms: 1, resume: 'a.png' })[1], 'Regarde a.png');
  // Entre deux étapes, son modèle réfléchit ou écrit ; à peine parti, rien n'est inventé.
  assert.deepEqual([travaille(null)[1], travaille({ genre: 'pense', ms: 1, resume: 'Secret.' })[1], ligne({}, { vivante: true })[1]], ['Pense', 'Pense', '']);
  assert.deepEqual(ligne({ tour: { etat: 'effet', etape: { genre: 'attend', resume: 'son tour' } } }), ['a-venir', '', 'À venir', false, 'En attente de son tour']);
  assert.deepEqual(ligne({ tour: { etat: 'attente', attente: { kind: 'accord' }, etape: { resume: 'rm -rf dist' } } }), ['a-vous', 'rm -rf dist', 'Attend', true, 'Attend votre accord']);
  assert.deepEqual(ligne({ rapport: lireLeRapport(rapport('c1', 'completed', '## Bilan\n\n**Les quatre** exports passent.')) }, { ms: 72_000 }), ['fait', 'Bilan', '1 min 12', false, '']);
  assert.deepEqual(ligne({ rapport: lireLeRapport(rapport('c1', 'error', ARRETE_PAR_VOUS)) }, { ms: 4000 }), ['arrete', 'Arrêté par vous', 'Arrêté · 4 s', true, '']);
  assert.deepEqual(ligne({ rapport: lireLeRapport(rapport('c1', 'error', 'Plus de place.')) }), ['rate', 'Plus de place.', 'Échec', true, '']);
  assert.deepEqual(ligne({ tour: { etat: 'echec', fin: { erreur: 'Le modèle ne répond plus.' } } })[1], 'Le modèle ne répond plus.');
  assert.deepEqual(ligne({}), ['arrete', '', 'Interrompu', true, '']);
  assert.ok(ligne({ rapport: lireLeRapport(rapport('c1', 'error', 'x'.repeat(500))) })[1].length <= 200, 'une erreur longue tient sur une ligne');
});

test('le résultat d’un appel, relu avec et sans les messages écrits en route', () => {
  assert.deepEqual(lireLeRapport(rapport('c-1', 'completed', 'Les quatre exports passent.')), {
    conversationId: 'c-1',
    fini: true,
    arrete: false,
    erreur: '',
    resultat: 'Les quatre exports passent.',
    messages: '',
  });
  const avec = lireLeRapport(rapport('c-2', 'completed', 'Rapport.\n\nDeux lignes.', ['Je commence par AVIF.', 'Grid.tsx seulement.']));
  assert.deepEqual([avec.messages, avec.resultat], ['Je commence par AVIF.\n\nGrid.tsx seulement.', 'Rapport.\n\nDeux lignes.']);
  const echec = lireLeRapport(rapport('c-3', 'error', 'Le modèle ne répond plus.', ['En route.']));
  assert.deepEqual([echec.fini, echec.arrete, echec.erreur, echec.messages], [false, false, 'Le modèle ne répond plus.', 'En route.']);
  // Un rapport coupé à la taille des résultats : lu jusqu'au bout.
  assert.equal(lireLeRapport('<task id="c-5" state="completed">\n<task_result>\nDébut du rap').resultat, 'Début du rap');
  // Un appel resté sans résultat n'en est pas un ; jamais parti, il est en échec, avec sa raison.
  assert.deepEqual([lireLeRapport('{"status":"cancelled","unanswered":true}'), lireLeRapport(undefined)], [null, null]);
  assert.equal(lireLeRapport('Error: This subagent could not start: Plein.').erreur, 'This subagent could not start: Plein.');
  const appel = appelTask('a', '  Tests des exports ', { task_id: 'c-1' });
  assert.deepEqual([estUnSousAgent(appel), estUnSousAgent({ function: { name: 'shell' } })], [true, false]);
  assert.deepEqual(argumentsDuSousAgent(appel), { nom: 'Tests des exports', genre: 'general', consigne: 'Consigne de   Tests des exports', reprend: 'c-1' });
  assert.equal(argumentsDuSousAgent({ function: { name: 'task', arguments: '{' } }).nom, 'Sous-agent');
});

for (const nombre of [1, 4, 8])
  test(`${nombre} sous-agent(s) d’une même réponse : une ligne chacun, dans l’ordre ; un clic entre dans sa conversation`, t => {
    poserPage(t);
    const ouverts = [],
      registre = registreDesSousAgents({ fil: fauxFil(), ouvrir: fiche => ouverts.push(fiche.conversationId) }),
      vue = reponse();
    for (let rang = 0; rang < nombre; rang++) annonce(registre, vue, `a${rang}`, `c${rang}`, `Tâche ${rang + 1}`);
    // Le même, annoncé deux fois (le fil repris) : une seule ligne.
    annonce(registre, vue, 'a0', 'c0', 'Tâche 1');
    assert.deepEqual(lignes(vue.article).map(ligne => dite(ligne)[1]), Array.from({ length: nombre }, (_, rang) => `Tâche ${rang + 1}`));
    assert.ok(lignes(vue.article).every(ligne => dite(ligne)[0] === 'En cours'));
    assert.deepEqual([...new Set(vue.delegues)].length, nombre, 'la trace garde leur place');
    const bouton = lignes(vue.article).at(-1).querySelector('button'),
      nom = bouton.querySelector('.ligne-verbe');
    // Un nom trop long est coupé, entier dans sa bulle ; seulement alors.
    assert.ok(nom.classList.contains('coupe'));
    Object.assign(nom, { scrollWidth: 300, clientWidth: 120 }).dire('pointerover');
    assert.equal(nom.dataset.tip, `Tâche ${nombre}`);
    Object.assign(nom, { scrollWidth: 100 }).dire('pointerover');
    assert.equal(nom.dataset.tip, undefined);
    assert.equal(bouton.getAttribute('aria-label'), `Ouvrir le sous-agent Tâche ${nombre}`);
    bouton.click();
    assert.deepEqual(ouverts, [`c${nombre - 1}`]);
  });

test('le fil change l’état de chaque ligne : son tour, l’accord à son nom, fini, échec, arrêté', t => {
  poserPage(t);
  const fil = fauxFil(),
    registre = registreDesSousAgents({ fil }),
    vue = reponse();
  annonce(registre, vue, 'a1', 'c1', 'Tests des exports');
  annonce(registre, vue, 'a2', 'c2', 'Traductions allemandes');
  annonce(registre, vue, 'a3', 'c3', 'Changelog 2.4');
  const signes = () => lignes(vue.article).map(ligne => dite(ligne)[0]);
  fil.etat('c2', 'contexte', { etape: { genre: 'attend', resume: 'son tour' } });
  assert.deepEqual(signes(), ['En cours', 'À venir', 'En cours']);
  // La conversation principale pose la demande au nom d'un seul : lui seul vous attend.
  fil.etat('p', 'attente', { attente: { kind: 'accord', qui: 'Tests des exports' } });
  assert.deepEqual(signes(), ['À vous', 'À venir', 'En cours']);
  fil.etat('p', 'effet');
  assert.equal(signes()[0], 'En cours');
  fil.etat('c2', 'fini', { texte: 'Tout est traduit.' });
  fil.etat('c3', 'echec', { fin: { erreur: 'Plus de place.' } });
  fil.etat('c1', 'interrompu');
  assert.deepEqual(lignes(vue.article).map(dite), [
    ['Arrêté', 'Tests des exports', 'Arrêté par vous', 'Arrêté'],
    ['Fait', 'Traductions allemandes', 'Tout est traduit.', ''],
    ['Raté', 'Changelog 2.4', 'Plus de place.', 'Échec'],
  ]);
});

test('deux sous-agents du même nom : seul celui qui demande un accord vous attend', t => {
  poserPage(t);
  const fil = fauxFil(),
    registre = registreDesSousAgents({ fil }),
    vue = reponse(),
    signes = () => lignes(vue.article).map(ligne => dite(ligne)[0]);
  annonce(registre, vue, 'a1', 'c1', 'Relecture');
  annonce(registre, vue, 'a2', 'c2', 'Relecture');
  fil.etat('p', 'attente', { attente: { kind: 'accord', qui: 'Relecture' }, etape: { genre: 'attend', resume: 'npm test', accord: true, appel: 'a2' } });
  assert.deepEqual(signes(), ['En cours', 'À vous']);
  fil.etat('p', 'effet');
  assert.deepEqual(signes(), ['En cours', 'En cours']);
});

test('son temps est celui du serveur, et avance chaque seconde ; quand il vous attend, il n’en montre pas', t => {
  poserPage(t);
  let heure = 0,
    battre = null;
  const fil = fauxFil(),
    registre = registreDesSousAgents({ fil, now: () => heure, every: faire => ((battre = faire), () => (battre = null)) }),
    vue = reponse(),
    bout = () => dite(lignes(vue.article)[0])[3];
  annonce(registre, vue, 'a1', 'c1', 'Grille');
  assert.equal(bout(), '', 'pas encore connu');
  fil.etat('c1', 'modele', { ms: 4000 });
  heure = 3000;
  battre();
  assert.equal(bout(), '7 s');
  fil.etat('c1', 'fini', { ms: 9000, bilan: { ms: 9000 } });
  assert.deepEqual([bout(), battre], ['9 s', null], 'plus rien ne bat');
});

test('ce qu’un sous-agent écrit en route se lit sous sa ligne ; la réponse finie, tout n’est plus que dans la trace', t => {
  poserPage(t);
  const fil = fauxFil(),
    registre = registreDesSousAgents({ fil }),
    vue = reponse(),
    ecrit = (qui, conversation, texte) => registre.message({ view: vue, evenement: { quoi: 'message-du-sous-agent', qui, conversation, texte } });
  annonce(registre, vue, 'a1', 'c1', 'Grille');
  annonce(registre, vue, 'a2', 'c2', 'Suite');
  const premier = ecrit('Grille', 'c1', 'Je la virtualise.'),
    second = ecrit('Grille', 'c1', 'C’est fait.');
  assert.equal(premier.getAttribute('aria-label'), 'Grille, à Axolithe');
  assert.equal(premier.querySelector('.texte').textContent, 'Je la virtualise.');
  // Sous la sienne, dans l'ordre, pas sous celle d'un autre.
  assert.deepEqual(vue.article.children, [lignes(vue.article)[0], premier, second, lignes(vue.article)[1]]);
  assert.equal(ecrit('Grille', 'c1', '  '), null, 'un message vide n’est pas montré');
  // Pendant la réponse, la trace montre sa ligne, pas ses messages (ils sont dans le fil).
  assert.equal(registre.dansLaTrace('a1').length, 1);
  fil.etat('c1', 'fini', { texte: 'Fini.' });
  fil.etat('p', 'fini');
  assert.equal(vue.article.children.length, 0);
  const [ligne, ...siens] = registre.dansLaTrace('a1');
  assert.deepEqual([dite(ligne)[2], siens], ['Fini.', [premier, second]]);
  assert.deepEqual(registre.dansLaTrace('inconnu'), []);
});

test('une réponse relue : leurs lignes sont dans sa trace, d’après leurs rapports ; celle qui se fait encore les remet dans le fil', async t => {
  poserPage(t);
  const appels = [
    { appel: appelTask('a1', 'Tests des exports'), resultat: { role: 'tool', tool_call_id: 'a1', content: rapport('c1', 'completed', 'ok', ['AVIF manque.']) } },
    { appel: appelTask('a2', 'Changelog'), resultat: { role: 'tool', tool_call_id: 'a2', content: rapport('c2', 'error', 'Panne.') } },
    { appel: appelTask('a3', 'Grille'), resultat: { role: 'tool', tool_call_id: 'a3', content: '{"status":"cancelled","unanswered":true}' } },
    { appel: { id: 'x', function: { name: 'shell', arguments: '{}' } } },
  ];
  const finie = registreDesSousAgents({}),
    vueFinie = reponse();
  finie.depuisLesAppels({ view: vueFinie, talkId: 'p', appels });
  assert.equal(vueFinie.article.children.length, 0, 'finie : rien dans le fil');
  assert.deepEqual(['a1', 'a2', 'a3', 'x'].map(appel => finie.dansLaTrace(appel).map(part => (part.classList.contains('sous-agent') ? dite(part) : part.querySelector('.texte').textContent))), [
    [['Fait', 'Tests des exports', 'ok', ''], 'AVIF manque.'],
    [['Raté', 'Changelog', 'Panne.', 'Échec']],
    [['Arrêté', 'Grille', '', 'Interrompu']],
    [],
  ]);
  // La page rechargée pendant qu'ils travaillent : leur tour relu, et le fil les suit ensuite.
  const lus = [],
    fil = fauxFil(),
    registre = registreDesSousAgents({
      fil,
      api: async chemin => (lus.push(chemin), { json: async () => ({ sousAgents: [{ conversationId: 'c3', appel: 'a3', tour: { id: 't3', etat: 'modele', ms: 5000 } }, { conversationId: 'c1', appel: 'a1', bilan: { ms: 8000 } }] }) }),
    }),
    vue = reponse();
  registre.depuisLesAppels({ view: vue, talkId: 'p', appels, vivante: true });
  assert.deepEqual(vue.article.children.map(part => (part.classList.contains('sous-agent') ? dite(part)[1] : 'message')), ['Tests des exports', 'message', 'Changelog', 'Grille']);
  await registre.relire('p');
  assert.deepEqual(lus, ['sous-agents?conversation=p']);
  assert.deepEqual(lignes(vue.article).map(ligne => dite(ligne)[3]), ['8 s', 'Échec', '5 s']);
  assert.equal(registre.de('c3').appel, 'a3');
  fil.etat('c3', 'fini', { texte: 'Virtualisée.' });
  assert.equal(dite(lignes(vue.article)[2])[2], 'Virtualisée.');
  // Des événements perdus : relus.
  fil.dire('trou', {});
  assert.equal(lus.length, 2);
});

test('un nouveau message ne réveille pas les sous-agents d’une réponse d’avant', t => {
  poserPage(t);
  const fil = fauxFil(),
    registre = registreDesSousAgents({ fil }),
    vue = reponse();
  registre.depuisLesAppels({
    view: reponse(),
    talkId: 'p',
    appels: [
      { appel: appelTask('a1', 'Tests des exports'), resultat: { role: 'tool', tool_call_id: 'a1', content: rapport('c1', 'completed', 'ok', ['AVIF manque.']) } },
      { appel: appelTask('a2', 'Grille'), resultat: { role: 'tool', tool_call_id: 'a2', content: '{"status":"cancelled","unanswered":true}' } },
    ],
  });
  const montres = () => [registre.dansLaTrace('a1').length, dite(registre.dansLaTrace('a2')[0])[3]];
  assert.deepEqual(montres(), [2, 'Interrompu']);
  annonce(registre, vue, 'a3', 'c3', 'Suite');
  fil.etat('p', 'outil');
  assert.deepEqual(montres(), [2, 'Interrompu']);
  assert.equal(dite(lignes(vue.article)[0])[0], 'En cours');
  // Sa fin perdue en route : dite par la page, tout rentre dans la trace.
  registre.principale('p', { vivante: false });
  assert.equal(vue.article.children.length, 0);
});

/** La conversation d'un sous-agent, avec ce que la page lui donne. */
function laVue(t, { messages = [], vivant = null, api = async () => ({ json: async () => ({}) }) } = {}) {
  const { $, corps } = poserPage(t),
    zone = $('chat-area'),
    [racine, principal] = ['vue-sous-agent', 'messages'].map($),
    panneau = $('chat-panel');
  corps.append(panneau);
  panneau.append(zone);
  zone.append(principal, racine);
  const saisie = { prompt: element('textarea'), modele: element('button'), joindre: element('button'), arret: element('button'), envoi: element('button'), vides: [], vider: texte => saisie.vides.push(texte) };
  saisie.prompt.placeholder = 'Écrivez à Axolithe…';
  saisie.joindre.dataset.tip = 'Joindre une image';
  const dits = [],
    suivis = [],
    enAttente = [],
    traces = [];
  const vue = vueSousAgent({
    racine,
    principal,
    zone,
    panneau,
    titre: () => 'Le site vitrine',
    api,
    notice: texte => dits.push(texte),
    saisie,
    ui: {
      reponse: (hote, parent, nom) => {
        const vue = { ...reponse(), nom, trace: { relire: garde => traces.push(garde) } };
        if (!parent) hote.append(vue.article);
        vue.article.append(vue.body);
        return vue;
      },
      utilisateur: (texte, hote) => hote.append(element('article', 'message user', texte)),
      texte: (cible, texte) => (cible.textContent = texte),
      lire: async () => messages,
      tourVivant: async () => vivant,
      // Suivi jusqu'à la fin de son tour (reprendreLeTour), qui ne vient pas ici.
      suivre: traits => (suivis.push(traits), new Promise(() => {})),
      enAttente: arrivee => enAttente.push(arrivee),
      corps: () => ({ project: 'inbox' }),
    },
  });
  return { vue, racine, principal, zone, panneau, saisie, dits, suivis, enAttente, traces };
}

test('sa conversation s’ouvre à la place de la principale, sous une barre qui dit d’où l’on vient ; Échap y ramène, là où vous étiez', async t => {
  const v = laVue(t, {
    messages: [
      { role: 'user', content: `${DEBUT}Vérifie les exports.` },
      { role: 'assistant', content: 'Je lance les tests.', etapes: [{ genre: 'pense', ms: 1000, resume: '' }] },
      { role: 'user', content: 'Ajoute aussi AVIF.' },
    ],
    vivant: { id: 't9', etat: 'modele' },
  });
  v.zone.scrollTop = 840;
  assert.deepEqual([v.racine.hidden, v.vue.ouverte()], [true, false]);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Tests des exports', principale: 'p' });
  assert.deepEqual([v.vue.ouverte(), v.vue.conversation(), v.vue.principale(), v.vue.nom()], [true, 'c1', 'p', 'Tests des exports']);
  assert.deepEqual([v.racine.hidden, v.principal.hidden, v.panneau.dataset.vue, v.zone.scrollTop], [false, true, 'sous-agent', 0]);
  // La barre, au-dessus de la conversation : « Le site vitrine / Tests des exports ».
  const { barre, retour, fil } = v.vue.elements;
  assert.deepEqual([barre.hidden, barre.textContent, barre.parentElement], [false, 'Le site vitrine/Tests des exports', v.panneau]);
  assert.equal(retour.getAttribute('aria-label'), 'Revenir à la conversation principale');
  // La saisie lui écrit ; le modèle et « Joindre » éteints avec leur raison.
  assert.equal(v.saisie.prompt.placeholder, SAISIE);
  assert.deepEqual([v.saisie.modele.disabled, v.saisie.modele.dataset.tip], [true, MEME_MODELE]);
  assert.deepEqual([v.saisie.joindre.disabled, v.saisie.joindre.dataset.tip], [true, TEXTE_SEUL]);
  await attendre();
  await attendre();
  // Ce qu'Axolithe lui a demandé, sa réponse à son nom avec sa trace, votre message ; puis son tour, suivi en direct.
  const [consigne, sienne, votre] = fil.children;
  assert.deepEqual([consigne.querySelector('.consigne-de').textContent, consigne.querySelector('.texte').textContent], ['Axolithe lui a demandé', 'Vérifie les exports.']);
  assert.deepEqual([sienne.className, sienne.textContent, votre.textContent], ['message assistant', 'Je lance les tests.', 'Ajoute aussi AVIF.']);
  assert.deepEqual(v.traces.map(garde => garde.etapes.length), [1]);
  // Votre message est le dernier : la suite commence une réponse neuve.
  assert.deepEqual([v.suivis.length, v.suivis[0].conversationId, v.suivis[0].hote, v.suivis[0].vue], [1, 'c1', fil, null]);
  v.zone.scrollTop = 0;
  let empeche = false;
  assert.equal(v.vue.touche({ key: 'Escape', defaultPrevented: false, preventDefault: () => (empeche = true) }), true);
  assert.deepEqual([empeche, v.vue.ouverte(), v.racine.hidden, barre.hidden, v.principal.hidden, v.zone.scrollTop], [true, false, true, true, false, 840]);
  // Le suivi cesse sans l'arrêter ; la saisie est rendue telle qu'elle était.
  assert.deepEqual([v.panneau.dataset.vue, v.suivis[0].quitter.aborted], [undefined, true]);
  assert.deepEqual([v.saisie.prompt.placeholder, v.saisie.joindre.dataset.tip], ['Écrivez à Axolithe…', 'Joindre une image']);
  assert.equal(v.vue.touche({ key: 'Escape', preventDefault() {} }), false, 'fermée : Échap ne la concerne plus');
});

test('le premier nom de la barre ramène aussi ; une autre conversation montrée ferme la vue sans y revenir', async t => {
  const v = laVue(t);
  v.zone.scrollTop = 300;
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p', consigne: 'Regarde la grille.' });
  assert.equal(v.vue.elements.fil.querySelector('.consigne .texte').textContent, 'Regarde la grille.', 'la consigne tout de suite');
  v.vue.elements.retour.click();
  assert.deepEqual([v.vue.ouverte(), v.zone.scrollTop], [false, 300]);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  v.vue.suivre('p');
  assert.equal(v.vue.ouverte(), true);
  v.zone.scrollTop = 55;
  v.vue.suivre('autre');
  assert.deepEqual([v.vue.ouverte(), v.zone.scrollTop], [false, 55]);
  assert.equal(v.vue.ouvrir({ nom: 'Sans' }), false, 'sans conversation connue, rien ne s’ouvre');
  await attendre();
});

test('écrire à un sous-agent : il travaille, le message attend ; il a fini, la phrase du serveur est dite et le texte reste', async t => {
  const envoyes = [];
  let fini = false;
  const v = laVue(t, {
    api: async (chemin, corps) => {
      envoyes.push([chemin, corps]);
      if (fini) throw Object.assign(new Error(FINI), { status: 409 });
      return { json: async () => ({ enAttente: { id: 'm1', conversationId: 'c1', message: corps.message } }) };
    },
  });
  assert.equal(await v.vue.envoyer('rien'), false);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  // « Entrée » deux fois de suite n'en envoie qu'un.
  assert.deepEqual(await Promise.all([v.vue.envoyer('  Ajoute AVIF.  '), v.vue.envoyer('Ajoute AVIF.')]), [true, true]);
  assert.equal(envoyes.length, 1);
  assert.deepEqual(envoyes[0], ['tours', { project: 'inbox', conversationId: 'c1', message: { role: 'user', content: 'Ajoute AVIF.' }, instructions: '' }]);
  assert.deepEqual([v.saisie.vides, v.enAttente.map(arrivee => arrivee.id)], [['Ajoute AVIF.'], ['m1']]);
  fini = true;
  assert.equal(await v.vue.envoyer('Et WebP ?'), true);
  assert.deepEqual(v.dits, ['Ce sous-agent a fini. Écrivez à la conversation principale : Axolithe peut le reprendre.']);
  assert.deepEqual(v.saisie.vides, ['Ajoute AVIF.']);
});

test('« Interrompre » dans sa vue n’arrête que lui, et seulement quand il travaille ; écrire remet Envoyer à côté', async t => {
  const envoyes = [],
    api = async chemin => (envoyes.push(chemin), { json: async () => ({}) }),
    v = laVue(t, { api, vivant: { id: 't7', etat: 'outil' } });
  assert.equal(v.vue.arreter(), false, 'la vue fermée : c’est celui de la conversation principale');
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  await attendre();
  await attendre();
  assert.deepEqual([v.saisie.arret.hidden, v.saisie.arret.getAttribute('aria-label'), v.saisie.envoi.hidden], [false, ARRETER, true]);
  v.saisie.prompt.value = 'Et le PNG';
  v.vue.peindre();
  assert.deepEqual([v.saisie.arret.hidden, v.saisie.envoi.hidden, v.saisie.envoi.disabled], [false, false, false]);
  assert.equal(v.vue.arreter(), true);
  assert.deepEqual(envoyes, ['tours/t7/arreter']);
  // Un sous-agent qui a fini : rien à arrêter d'ici, et jamais la conversation principale.
  const w = laVue(t, { api });
  w.vue.ouvrir({ conversationId: 'c2', nom: 'Fini', principale: 'p' });
  await attendre();
  await attendre();
  assert.deepEqual([w.saisie.arret.hidden, w.saisie.envoi.hidden, w.vue.arreter()], [true, false, true]);
  assert.equal(envoyes.length, 1);
});

test('la consigne se reconnaît à son début ; vos messages au sous-agent n’en sont pas', () => {
  assert.deepEqual([consigneDe(`${DEBUT}Vérifie.`), consigneDe('Vérifie.'), consigneDe(undefined)], ['Vérifie.', null, null]);
});

test('le fil du tour principal annonce ses sous-agents et leurs messages ; une vue fermée cesse de suivre sans arrêter', async t => {
  poserPage(t);
  const fil = fauxFil(),
    vus = [],
    envoyes = [],
    quitter = new AbortController(),
    trace = { montrer() {}, finir() {}, bilan() {}, pensee() {}, penseeFinie() {}, pense() {}, reponse() {}, vitesses() {} };
  let relu = 0;
  const fin = reprendreLeTour({
    api: async chemin => (envoyes.push(chemin), { json: async () => ({ etat: 'effet' }) }),
    fil,
    ui: {
      assistantMessage: () => ({ trace, body: element('div'), note: element('div') }),
      renderText() {},
      scrollToBottom() {},
      accord() {},
      plan() {},
      creationsFinies() {},
      sousAgent: ({ talkId, evenement }) => vus.push(['ligne', talkId, evenement.nom]),
      messageDuSousAgent: ({ talkId, evenement }) => vus.push(['message', talkId, evenement.texte]),
    },
    conversationId: 'p',
    tour: { id: 't1', etat: 'effet', texte: '', raisonnement: '' },
    quitter: quitter.signal,
    relire: async () => relu++,
    debut() {},
    fin() {},
  });
  fil.dire('tour', { id: 't1', conversationId: 'p', quoi: 'sous-agent', appel: 'a1', conversation: 'c1', nom: 'Grille', genre: 'general' });
  fil.dire('tour', { id: 't1', conversationId: 'p', quoi: 'message-du-sous-agent', qui: 'Grille', conversation: 'c1', texte: 'En route.' });
  assert.deepEqual(vus, [['ligne', 'p', 'Grille'], ['message', 'p', 'En route.']]);
  quitter.abort();
  assert.equal(await fin, true);
  assert.equal(relu, 0);
  assert.ok(!envoyes.some(chemin => chemin.endsWith('/arreter')));
});

test('la conversation d’un sous-agent ouverte : seulement les demandes faites à son nom', async t => {
  poserPage(t);
  const { fileDesDemandes } = await import('../public/chat/demandes/file.mjs'),
    { demandesDAccord, quiDemande } = await import('../public/chat/demandes/accords.mjs'),
    racine = document.createElement('div');
  let vue = '';
  const file = fileDesDemandes({ racine, montree: (_talkId, demande) => !vue || demande.kind === 'continuer' || quiDemande(demande) === vue }),
    accords = demandesDAccord({ file, repondre: async () => {} });
  const commande = { kind: 'accord', genre: 'commande', lieu: 'dedans', detail: 'npm test' };
  accords.montrer({ tourId: 't1', talkId: 'p', demande: { ...commande, id: 'q1', qui: 'Tests des exports' } });
  accords.montrer({ tourId: 't2', talkId: 'p', demande: { ...commande, id: 'q2', qui: 'Grille' } });
  assert.equal(file.enCours().demande.id, 'q1');
  vue = 'Grille';
  file.suivre();
  assert.equal(file.enCours().demande.id, 'q2');
  vue = 'Changelog';
  file.suivre();
  assert.equal(racine.hidden, true);
});
