/** La mémoire dans la réflexion : « Rappelé », « Retenu », « Changé », « Oublié », le signet, et vos anciennes conversations. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { appelsDuTour, avecLeursAppels } from '../public/chat/trace/appels.mjs';
import { contenuDit } from '../public/chat/trace/contenu.mjs';
import { etapeLue, ligneDite } from '../public/chat/trace/etapes.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const souvenir = (plus = {}) => ({ id: 'm1', texte: 'Réponses courtes', ou: 'projet', projet: 'p1', conversation: 'c1', titre: 'Le titre', dit: 'fais court', le: '2026-12-25T10:00:00', oublie: false, ...plus });
const retient = (fait = 'retenu', plus = {}) => ({ genre: 'retient', ms: 0, resume: '', fait, souvenir: souvenir(plus.souvenir), ...(plus.avant ? { avant: plus.avant } : {}) });
const rappelle = { genre: 'rappelle', ms: 0, resume: '2 souvenirs', souvenirs: [{ id: 'a', texte: 'Pas de tiret', ou: 'partout' }, { id: 'b', texte: 'En Rust', ou: 'projet', avant: 'En C' }] };

/** Une réponse finie, sa trace ouverte, avec un serveur de mémoire imité. */
function reponse(t, etapes, { ici = 'p1', ...outils } = {}) {
  const { passer } = poserPage(t),
    appels = [],
    ouvertes = [];
  let tenu = etapes.find(etape => etape.genre === 'retient')?.souvenir;
  const geste = nom => async (id, valeur) => {
    appels.push([nom, id, ...(valeur === undefined ? [] : [valeur])]);
    return (tenu = { ...tenu, ...{ corriger: { texte: valeur }, deplacer: { ou: valeur }, oublier: { oublie: true }, remettre: { oublie: false } }[nom] });
  };
  const trace = traceDeReponse({
    nom: 'Axolithe',
    outils: {
      dire: erreur => appels.push(['dit', erreur]),
      quandChange: () => {},
      ici: () => ici,
      projets: () => [{ id: 'p1', name: 'Page d’accueil' }, { id: 'p2', name: 'Le logo' }],
      memoire: Object.fromEntries(['corriger', 'deplacer', 'oublier', 'remettre'].map(nom => [nom, geste(nom)])),
      ouvrirConversation: id => ouvertes.push(id),
      ...outils,
    },
  });
  document.body.append(trace.tete, trace.bloc);
  trace.relire({ etapes, bilan: { ms: 900 } });
  const lignes = () => trace.bloc.children.map(ligne => ['.ligne-verbe', '.ligne-objet', '.ligne-bout'].map(classe => ligne.querySelector(classe).textContent));
  const signet = () => trace.tete.querySelector('.tete-signet');
  return {
    trace,
    appels,
    ouvertes,
    lignes,
    signet,
    ouvrir: () => trace.tete.click(),
    deplier(rang) {
      passer(200);
      trace.bloc.children[rang].querySelector('.ligne').click();
      return trace.bloc.children[rang].querySelector('.puits');
    },
  };
}
const passe = async () => (await attendre(), await attendre());

test('fermée, la réflexion porte un signet qui dit ce qui est retenu ; ouverte, la ligne le dit à sa place', t => {
  const r = reponse(t, [rappelle, { genre: 'lit', ms: 300, resume: 'a.rs' }, retient()]);
  assert.equal(r.signet().hidden, false);
  assert.equal(r.signet().dataset.tip, 'Réponses courtes');
  assert.equal(r.signet().getAttribute('aria-label'), 'Retenu : Réponses courtes');
  r.ouvrir();
  assert.equal(r.signet().hidden, true);
  assert.deepEqual(r.lignes(), [
    ['Rappelé', '2 souvenirs', 'Partout, ce projet'],
    ['Lu', 'a.rs', '< 1 s'],
    ['Retenu', 'Réponses courtes', 'Ce projet'],
  ]);
  // Le rappel n'est pas un travail : pas de trait pour lui.
  assert.equal(r.trace.tete.querySelectorAll('[data-trait]').length, 2);
});

test('« Rappelé » montre chaque phrase et où elle sert ; la bulle dit ce qu’il y avait avant', t => {
  const r = reponse(t, [rappelle]);
  r.ouvrir();
  const puits = r.deplier(0),
    lignes = puits.querySelectorAll('li');
  assert.deepEqual(lignes.map(ligne => [ligne.children[0].textContent, ligne.querySelector('.souvenir-ou').textContent]), [['Pas de tiret', 'Partout'], ['En Rust', 'Ce projet']]);
  assert.equal(lignes[1].dataset.tip, 'Avant : En C');
});

test('un souvenir retenu : d’où il vient, ses trois endroits, « Corriger », « Oublier » puis « Remettre »', async t => {
  const r = reponse(t, [retient()]);
  r.ouvrir();
  const puits = r.deplier(0),
    endroits = () => puits.querySelectorAll('[role="radio"]'),
    coche = () => endroits().filter(un => un.getAttribute('aria-checked') === 'true').map(un => un.textContent);
  assert.equal(puits.querySelector('.prose').textContent, '« fais court »');
  assert.deepEqual(endroits().map(un => un.textContent), ['Cette conversation', 'Ce projet', 'Partout']);
  assert.deepEqual(coche(), ['Ce projet']);
  // Au clavier, les flèches passent d'un endroit à l'autre.
  endroits()[1].focus();
  endroits()[1].dire('keydown', { key: 'ArrowRight' });
  await passe();
  assert.deepEqual(r.appels.at(-1), ['deplacer', 'm1', 'partout']);
  assert.deepEqual(coche(), ['Partout']);
  assert.equal(r.lignes()[0][2], 'Partout', 'la ligne le dit aussitôt');
  leBouton(puits, 'Corriger').click();
  const saisie = puits.querySelector('.souvenir-champ input');
  saisie.value = 'Réponses très courtes';
  saisie.dire('keydown', { key: 'Enter' });
  await passe();
  assert.deepEqual(r.appels.at(-1), ['corriger', 'm1', 'Réponses très courtes']);
  assert.equal(r.lignes()[0][1], 'Réponses très courtes');
  leBouton(puits, 'Oublier').click();
  await passe();
  assert.equal(r.lignes()[0][0], 'Oublié');
  assert.equal(puits.querySelectorAll('[role="radio"]').length, 0);
  assert.equal(document.activeElement.textContent, 'Remettre');
  leBouton(puits, 'Remettre').click();
  await passe();
  assert.equal(r.lignes()[0][0], 'Retenu');
  assert.equal(endroits().length, 3);
});

test('un oubli remis se lit comme un souvenir en service, et son signet revient', t => {
  const r = reponse(t, [retient('oublie', { souvenir: { oublie: false } })]);
  assert.equal(r.signet().hidden, false);
  r.ouvrir();
  assert.equal(r.lignes()[0][0], 'Retenu');
  assert.ok(leBouton(r.deplier(0), 'Oublier'));
});

test('« Changé » montre l’ancienne phrase barrée ; hors d’un projet, « Ce projet » est grisé avec sa raison', t => {
  const r = reponse(t, [retient('change', { avant: 'Réponses longues', souvenir: { ou: 'partout' } })], { ici: 'inbox' });
  r.ouvrir();
  assert.equal(r.lignes()[0][0], 'Changé');
  const puits = r.deplier(0);
  assert.equal(puits.querySelector('.souvenir-avant .moins').textContent, 'Réponses longues');
  const projet = puits.querySelectorAll('[role="radio"]')[1];
  assert.equal(projet.getAttribute('aria-disabled'), 'true');
  assert.match(projet.dataset.tip ?? '', /dans aucun projet/);
});

test('un souvenir qui arrive après coup se pose sans rien rouvrir ; la liste redite vide retire la ligne', t => {
  const r = reponse(t, [{ genre: 'lit', ms: 300, resume: 'a.rs' }]);
  assert.equal(r.signet().hidden, true);
  r.trace.memoire([retient()]);
  assert.equal(r.signet().hidden, false);
  assert.ok(r.signet().classList.contains('naissant'));
  assert.equal(r.trace.ouverte(), false);
  r.ouvrir();
  assert.equal(r.lignes().length, 2);
  r.trace.memoire([]);
  assert.equal(r.lignes().length, 1);
});

test('vos anciennes conversations : une pastille chacune ; un clic la montre, un autre sur la même l’ouvre', t => {
  const conversations = [
      { id: 'c1', titre: 'Le premier', le: '2026-10-12T10:00:00', extrait: 'un passage' },
      { id: 'c2', titre: 'Le second', le: '2026-10-13T10:00:00', extrait: 'un autre' },
    ],
    r = reponse(t, [{ genre: 'cherche', ms: 40, resume: 'logo', conversations }]);
  r.ouvrir();
  assert.deepEqual(r.lignes(), [['Cherché', 'vos conversations : logo', '2 conversations']]);
  const puits = r.deplier(0),
    pastilles = puits.querySelectorAll('.sites button');
  assert.deepEqual(pastilles.map(un => [un.textContent, un.getAttribute('aria-pressed')]), [['Le premier', 'true'], ['Le second', 'false']]);
  assert.match(puits.querySelector('.prose').textContent, /^12 octobre.*un passage$/);
  pastilles[1].click();
  assert.deepEqual([r.ouvertes, puits.querySelector('.prose p').textContent], [[], '13 octobre']);
  pastilles[1].click();
  assert.deepEqual(r.ouvertes, ['c2']);
});

test('dès qu’elle commence, une recherche dans vos conversations n’est pas une recherche de fichiers', () => {
  const vive = { ...etapeLue({ genre: 'cherche', ms: 0, resume: 'logo lampe', conversations: [] }), vivante: true };
  assert.deepEqual([ligneDite(vive).verbe, ligneDite(vive).objet], ['Cherche', 'vos conversations : logo, lampe']);
  assert.doesNotMatch(ligneDite(vive).bout, /conversation/);
  // Refusée ou ratée, elle garde l'appel de `recall` : son erreur exacte se lit.
  const appels = appelsDuTour([{ role: 'assistant', tool_calls: [{ id: 'r1', function: { name: 'recall', arguments: '{"words":["logo"]}' } }] }, { role: 'tool', tool_call_id: 'r1', content: 'Error: the index is not ready' }], 0),
    [ratee] = avecLeursAppels([{ ...etapeLue({ genre: 'cherche', ms: 3, resume: 'logo', appel: 'r1', conversations: [] }), appel: 'r1', issue: 'echec' }], appels);
  assert.equal(ratee.contenu.nom, 'recall');
  assert.match(JSON.stringify(contenuDit(ratee)), /the index is not ready/);
});

test('une conversation lue se nomme ; une recherche vide le dit et n’a rien à ouvrir', t => {
  const r = reponse(t, [
    { genre: 'lit', ms: 40, resume: 'c1', conversation: { id: 'c1', titre: 'Le premier', le: '2026-10-12T10:00:00', extrait: 'tout' } },
    { genre: 'cherche', ms: 40, resume: 'rien', conversations: [] },
  ]);
  r.ouvrir();
  assert.deepEqual(r.lignes(), [['Lu', 'Le premier', '12 octobre'], ['Cherché', 'vos conversations : rien', 'Aucune conversation']]);
  assert.equal(r.trace.bloc.children[1].querySelector('.ligne').getAttribute('aria-expanded'), null);
});

test('effacée depuis, une conversation garde sa place : « conversation effacée », grisée, sans clic ni date', t => {
  const effacee = { effacee: true },
    la = { id: 'c2', titre: 'Le second', le: '2026-10-13T10:00:00', extrait: 'un autre' },
    r = reponse(t, [
      { genre: 'lit', ms: 40, resume: '', conversation: effacee },
      { genre: 'cherche', ms: 40, resume: 'logo', conversations: [effacee, la] },
      { genre: 'cherche', ms: 40, resume: 'phare', conversations: [effacee] },
    ]);
  r.ouvrir();
  assert.deepEqual(r.lignes(), [
    ['Lu', 'conversation effacée', ''],
    ['Cherché', 'vos conversations : logo', '2 conversations'],
    ['Cherché', 'vos conversations : phare', '1 conversation'],
  ]);
  const [lue] = r.trace.bloc.children;
  assert.ok(lue.classList.contains('partie'));
  assert.equal(lue.querySelector('.ligne').disabled, true);
  // Celle qui reste est choisie d'emblée ; la place de l'autre n'est pas un bouton.
  const puits = r.deplier(1);
  assert.deepEqual(puits.querySelector('.sites').children.map(une => [une.textContent, une.getAttribute('aria-pressed')]), [['conversation effacée', null], ['Le second', 'true']]);
  assert.match(puits.querySelector('.prose').textContent, /un autre$/);
  puits.querySelector('.sites button').click();
  assert.deepEqual(r.ouvertes, ['c2']);
  const seule = r.deplier(2);
  assert.deepEqual([seule.textContent, seule.querySelector('.prose')], ['conversation effacée', null]);
});

test('un souvenir remplacé : « Remplacé », barré comme un oublié, sans aucun geste ni signet', t => {
  const r = reponse(t, [retient('retenu', { souvenir: { remplace: true } })]);
  assert.equal(r.signet().hidden, true);
  r.ouvrir();
  assert.deepEqual(r.lignes(), [['Remplacé', 'Réponses courtes', 'Ce projet']]);
  assert.ok(r.trace.bloc.children[0].classList.contains('barree'));
  const puits = r.deplier(0);
  assert.equal(puits.querySelector('.prose').textContent, '« fais court »');
  assert.equal(puits.querySelectorAll('button').length, 0, 'ni ses trois endroits, ni « Corriger », ni « Remettre »');
});

test('l’événement « memoire » marque « Remplacé » une réponse déjà affichée, et sa ligne ouverte perd ses gestes', t => {
  const r = reponse(t, [retient('change', { avant: 'Réponses longues' })]);
  r.ouvrir();
  const puits = r.deplier(0);
  assert.ok(leBouton(puits, 'Oublier'));
  r.trace.memoire([retient('change', { avant: 'Réponses longues', souvenir: { remplace: true } })]);
  assert.equal(r.lignes()[0][0], 'Remplacé');
  assert.equal(puits.querySelectorAll('button').length, 0);
  assert.equal(puits.querySelector('.souvenir-avant'), null);
  assert.equal(r.trace.tete.querySelector('[data-trait]').dataset.tip, 'Remplacé · Réponses courtes');
});
