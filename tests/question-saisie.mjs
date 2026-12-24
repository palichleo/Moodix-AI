/**
 * Moodix vous pose une question : elle prend la place de la saisie (public/chat/demandes/question.mjs, saisie.mjs), dans la même
 * file que le reste (file.mjs). Ce qu'on écrivait ne se perd pas, et aucune touche ne répond toute seule.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { demandesDuChat } from '../public/chat/demandes/demandes.mjs';
import { blocDeQuestion } from '../public/chat/demandes/question.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const mots = zone => zone.querySelectorAll('.interroge-mot').map(mot => mot.textContent);
const reponse = (zone, mot) => zone.querySelectorAll('.interroge-reponse').find(une => une.querySelector('.interroge-mot').textContent === mot);
const visee = zone => zone.querySelector('.interroge [data-visee]')?.textContent ?? '';

/**
 * La saisie de la page, sa case et ce qui est joint, le bout du fil, et ce qui part ; `ecran()` : la conversation montrée.
 * `taper(touche)` : une touche là où est le clavier, comme dans la page : la lettre s'écrit si rien ne l'a prise.
 */
function laPage(t, { ecran = () => 'c1', ...plus } = {}) {
  const page = poserPage(t),
    faire = (balise, traits = {}) => Object.assign(document.createElement(balise), traits),
    [racine, zone, ou, cadre, joints, texte] = [faire('div'), faire('main'), faire('div'), faire('form'), faire('div', { className: 'attachments' }), faire('textarea')],
    envoyes = [],
    annonces = [];
  let dictee = false;
  zone.append(racine);
  joints.append(faire('div', { className: 'attachment' }));
  cadre.append(joints, texte);
  ou.append(cadre);
  page.corps.append(zone, ou);
  const demandes = demandesDuChat({
    racine,
    zone,
    ou,
    saisie: { cadre, texte, libre: () => !dictee },
    montree: (talkId, demande) => demande.kind === 'carte' || talkId === ecran(),
    repondre: async (...dit) => void envoyes.push(dit),
    quandChange: (bloc, tenait) => {
      annonces.push([bloc?.nom ?? null, tenait]);
      if (tenait) (bloc?.element ?? texte).focus();
    },
    ...plus,
  });
  return {
    racine, cadre, texte, joints, demandes, envoyes, annonces,
    /** Le temps d'être vue. */
    vue: () => page.passer(800),
    dicter: oui => void (dictee = oui),
    question: () => cadre.querySelector('.interroge'),
    taper(key, plus = {}) {
      const la = document.activeElement,
        evenement = la.dire('keydown', { key, ...plus });
      if (evenement.defaultPrevented) return false;
      // (La lettre s'écrit là où le clavier est alors.)
      const ici = document.activeElement;
      if (key.length === 1 && ici.balise === 'textarea') {
        ici.value += key;
        ici.dire('input');
      } else if (key === 'Enter' && ici.balise === 'button') ici.click();
      return true;
    },
  };
}
const CONTINUER = { kind: 'continuer', id: 'q9', reponses: 25 },
  COMMANDE = { kind: 'accord', id: 'q1', outil: 'shell', genre: 'commande', raison: 'commande', detail: 'npm test' },
  CHOIX = { kind: 'choice', question: 'Laquelle ?', takes: [3, 5] },
  REMARQUES = { kind: 'remarks', items: [{ take: 3, understood: 'La lune plus basse.' }] };
/** Une question venue d'un clic, comme « Remettre ». */
function duClic(page, { reponses, ...plus } = {}) {
  const faites = [],
    bloc = blocDeQuestion({
      nom: 'Remettre ?',
      phrase: ['Remettre les ', { mot: '2 fichiers', ouvre: () => Object.assign(document.createElement('div'), { className: 'essai-liste' }) }, ' ?'],
      reponses: reponses?.(faites) ?? [
        { mot: 'Remettre', suite: 'Comme avant', action: () => faites.push('remettre') },
        { mot: 'Ne rien changer', sortie: true, action: () => (faites.push('rien'), page.demandes.retirer('remise')) },
      ],
      duClic: true,
      ...plus,
    });
  page.demandes.poser('remise', { talkId: 'c1', demande: { kind: 'remise' }, bloc, devant: true });
  return { bloc, faites };
}

test('elle prend la place de la saisie : une phrase, une ligne par réponse, rien de visé ; répondue, la saisie revient telle qu’elle était', async t => {
  const page = laPage(t),
    { cadre, texte, joints, racine, envoyes } = page;
  texte.value = 'Et le logo';
  page.demandes.accord({ tourId: 't9', talkId: 'c1', demande: CONTINUER });
  const bloc = page.question();
  assert.equal(cadre.children[0], bloc, 'au-dessus de la case');
  assert.deepEqual([racine.hidden, racine.children.length], [true, 0], 'rien au bout du fil');
  assert.equal(bloc.querySelector('.interroge-phrase').textContent, 'Moodix a déjà répondu 25 fois dans ce message. Continuer ?');
  assert.deepEqual(mots(bloc), ['Continuer', 'Arrêter']);
  assert.equal(bloc.querySelector('.interroge-suite').textContent, 'Ce qui est fait le reste');
  assert.deepEqual(bloc.querySelectorAll('.interroge-touche').map(une => une.textContent), ['1', 'Échap']);
  assert.equal(visee(cadre), '');
  assert.equal(cadre.dataset.question, 'mots', 'on peut aussi écrire');
  // La même case, le même texte, les mêmes pièces jointes : rien n'est copié ni refait.
  assert.deepEqual([texte.parentElement, texte.value, joints.parentElement, joints.children.length], [cadre, 'Et le logo', cadre, 1]);
  page.vue();
  reponse(bloc, 'Continuer').click();
  reponse(bloc, 'Arrêter').click();
  await attendre();
  assert.deepEqual(envoyes, [['t9', 'q9', 'allow']], 'une seule réponse');
  page.demandes.accord({ tourId: 't9' });
  assert.deepEqual([page.question(), cadre.dataset.question, texte.value, joints.parentElement], [null, undefined, 'Et le logo', cadre]);
});

test('elle arrive pendant qu’on écrit : la phrase continue sous les doigts ; ni Entrée, ni Échap, ni un clic ne répondent aussitôt', t => {
  const page = laPage(t),
    { texte, envoyes } = page;
  texte.focus();
  for (const lettre of 'Et le lo') page.taper(lettre);
  page.demandes.accord({ tourId: 't9', talkId: 'c1', demande: CONTINUER });
  for (const lettre of 'go 1') page.taper(lettre);
  assert.deepEqual([texte.value, document.activeElement === texte], ['Et le logo 1', true], 'un chiffre tapé dans un texte reste un chiffre');
  assert.equal(page.taper('Enter'), true, 'Entrée reste à la saisie');
  assert.equal(page.demandes.question().entend(), false, 'où elle ne répond pas encore');
  page.taper('Escape');
  assert.equal(document.activeElement, texte);
  // Le clic était pour la case, qu'elle vient de remplacer.
  reponse(page.question(), 'Arrêter').click();
  assert.deepEqual(envoyes, []);
  page.vue();
  assert.equal(page.demandes.question().entend(), true);
  // Vue : la première fois, Échap rend le clavier aux réponses ; la seconde, il répond.
  texte.focus();
  page.taper('Escape');
  assert.deepEqual([document.activeElement, envoyes.length, texte.value], [page.question(), 0, 'Et le logo 1']);
  page.taper('Escape');
  assert.deepEqual(envoyes, [['t9', 'q9', 'deny']]);
});

test('elle ne prend le clavier que venue de votre geste, ou quand elle cache la case où vous écriviez', async t => {
  const page = laPage(t),
    ailleurs = document.createElement('input');
  document.body.append(ailleurs);
  ailleurs.focus();
  void page.demandes.demander({ request: REMARQUES, tourId: 't1', talkId: 'c1' });
  await attendre();
  assert.deepEqual([page.cadre.dataset.question, document.activeElement === ailleurs], ['seule', true], 'on était ailleurs');
  page.demandes.retirer('prises-t1');
  page.texte.focus();
  page.texte.value = 'Mon brouillon';
  void page.demandes.demander({ request: REMARQUES, tourId: 't1', talkId: 'c1' });
  await attendre();
  assert.equal(document.activeElement, page.question(), 'sa case est cachée');
  // Ce que l'on finissait de taper n'y répond pas.
  for (const touche of ['1', 'Enter', ' ', 'ArrowDown', 'Escape']) page.taper(touche);
  assert.deepEqual([visee(page.cadre), page.question() !== null, page.texte.value], ['', true, 'Mon brouillon']);
  page.vue();
  page.taper('1');
  await attendre();
  assert.deepEqual([page.question(), document.activeElement === page.texte, page.texte.value], [null, true, 'Mon brouillon'], 'répondue, le clavier revient à la case');
});

test('au clavier : les flèches visent, Entrée répond à ce qui est visé et à rien d’autre, une lettre va dans la case', t => {
  const page = laPage(t);
  page.texte.value = 'abc';
  page.demandes.accord({ tourId: 't9', talkId: 'c1', demande: CONTINUER });
  page.vue();
  page.question().focus();
  page.taper('Enter');
  assert.deepEqual(page.envoyes, [], 'rien de visé : rien');
  page.taper('ArrowDown');
  assert.match(visee(page.cadre), /^Continuer/);
  assert.equal(page.question().dataset.clavier, '1', 'les touches se montrent');
  page.taper('ArrowDown');
  page.taper('ArrowDown');
  assert.match(visee(page.cadre), /^Continuer/, 'en rond');
  page.taper('d');
  assert.deepEqual([page.texte.value, document.activeElement === page.texte, visee(page.cadre), page.question().dataset.clavier], ['abcd', true, '', undefined]);
  // Une case vide rend les flèches aux réponses ; écrite, elles y restent.
  page.taper('ArrowUp');
  assert.equal(document.activeElement, page.texte);
  page.texte.value = '';
  page.taper('ArrowUp');
  assert.match(visee(page.cadre), /^Arrêter/);
  page.taper('Enter');
  assert.deepEqual(page.envoyes, [['t9', 'q9', 'deny']]);
});

test('venue d’un clic : elle entend tout de suite ; Échap ferme ce que « 2 fichiers » a ouvert, puis la question', t => {
  const page = laPage(t);
  page.texte.value = 'Un mot';
  page.texte.focus();
  const { faites } = duClic(page),
    liste = () => page.question().querySelector('.essai-liste'),
    lien = page.question().querySelector('.interroge-lien');
  assert.deepEqual([page.cadre.dataset.question, document.activeElement === page.question()], ['seule', true]);
  page.taper('Enter');
  assert.deepEqual(faites, []);
  lien.click();
  assert.deepEqual([page.question().children[0].contains(liste()), lien.getAttribute('aria-expanded')], [true, 'true'], 'au-dessus de la phrase');
  page.taper('Escape');
  assert.deepEqual([liste(), lien.getAttribute('aria-expanded'), faites.length, page.question() !== null], [null, 'false', 0, true]);
  page.taper('Escape');
  assert.deepEqual([faites, page.question(), document.activeElement === page.texte, page.texte.value], [['rien'], null, true, 'Un mot']);
});

test('les chiffres : la réponse de ce rang, jamais la sortie ; sur un clavier français, sans Maj, sauf là où l’on peut écrire', t => {
  const page = laPage(t),
    trois = faites => [...['un', 'deux'].map(mot => ({ mot, action: () => faites.push(mot) })), { mot: 'rien', sortie: true, action: () => faites.push('rien') }];
  const { faites } = duClic(page, { reponses: trois });
  for (const [key, code] of [['3', 'Digit3'], ['9', 'Digit9'], ['2', 'Numpad2'], ['&', 'Digit1'], ['"', 'Digit3']]) page.taper(key, { code });
  page.taper('1', { ctrlKey: true, code: 'Digit1' });
  assert.deepEqual(faites, ['deux', 'un']);
  page.demandes.retirer('remise');
  page.demandes.accord({ tourId: 't9', talkId: 'c1', demande: CONTINUER });
  page.vue();
  page.question().focus();
  page.taper('é', { code: 'Digit2' });
  assert.deepEqual([page.texte.value, page.envoyes], ['é', []], 'une lettre reste une lettre');
});

test('un seul fond clair, sous la souris qui bouge : celle qui était là quand la question arrive ne vise rien', t => {
  const page = laPage(t),
    { bloc } = duClic(page),
    [remettre, rien] = page.question().querySelectorAll('.interroge-reponse');
  remettre.dire('pointermove', { movementX: 0, movementY: 0 });
  assert.equal(visee(page.cadre), '');
  remettre.dire('pointermove', { movementX: 2, movementY: 0 });
  assert.match(visee(page.cadre), /^Remettre/);
  rien.dire('pointermove', { movementX: 0, movementY: 3 });
  assert.deepEqual([page.question().querySelectorAll('[data-visee]').length, visee(page.cadre)], [1, 'Ne rien changerÉchap']);
  bloc.element.dire('pointerleave');
  assert.equal(visee(page.cadre), '');
});

test('une réponse qui ne peut pas servir est grisée, sa raison à côté ; elle ne répond à rien', t => {
  const page = laPage(t),
    { faites } = duClic(page, { reponses: faites => [{ mot: 'Remettre', suite: 'Comme avant', eteint: 'notes.txt n’est plus là', action: () => faites.push('remettre') }, { mot: 'Ne rien changer', sortie: true, action: () => faites.push('rien') }] }),
    grise = reponse(page.cadre, 'Remettre');
  assert.deepEqual([grise.getAttribute('aria-disabled'), grise.querySelector('.interroge-suite').textContent], ['true', 'notes.txt n’est plus là']);
  grise.click();
  page.taper('1');
  page.taper('ArrowDown');
  page.taper('Enter');
  assert.deepEqual(faites, []);
});

test('des remarques à relire : Entrée les accepte, avec Maj elle va à la ligne ; Échap rend d’abord le clavier aux réponses', async t => {
  const page = laPage(t),
    dite = page.demandes.demander({ request: REMARQUES, tourId: 't1', talkId: 'c1' });
  await attendre();
  page.vue();
  const corrige = page.question().querySelector('textarea');
  corrige.focus();
  for (const lettre of ' 2') page.taper(lettre);
  assert.equal(page.taper('ArrowUp'), true, 'les flèches restent à un texte écrit');
  assert.equal(page.taper('Enter', { shiftKey: true }), true);
  page.taper('Escape');
  assert.deepEqual([document.activeElement === page.question(), page.question() !== null], [true, true]);
  corrige.focus();
  page.taper('Enter');
  assert.deepEqual((await dite).items, [{ take: 3, understood: 'La lune plus basse. 2' }]);
});

test('deux prises : les flèches vont d’une image à l’autre puis à « Aucune des deux »', async t => {
  const page = laPage(t),
    dite = page.demandes.demander({ request: CHOIX, tourId: 't1', talkId: 'c1' });
  await attendre();
  page.vue();
  page.question().focus();
  const vues = [];
  for (const touche of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowLeft']) {
    page.taper(touche);
    vues.push(visee(page.cadre));
  }
  assert.deepEqual(vues, ['Prise 31', 'Prise 52', 'Aucune des deuxÉchap', 'Prise 52']);
  page.taper('Enter');
  assert.equal((await dite).take, 5);
});

test('une autorisation et une question en même temps : une à la fois, la plus ancienne d’abord, chacune à sa place', async t => {
  const page = laPage(t),
    { racine, demandes, annonces } = page;
  demandes.accord({ tourId: 't1', talkId: 'c1', demande: COMMANDE });
  demandes.accord({ tourId: 't2', talkId: 'c1', demande: CONTINUER });
  assert.deepEqual([racine.hidden, racine.querySelector('.demande-compte').textContent, page.question(), demandes.question()], [false, '1 sur 2', null, null]);
  demandes.accord({ tourId: 't1' });
  assert.deepEqual([racine.hidden, racine.children.length, page.question().querySelector('.interroge-compte').hidden], [true, 0, true]);
  assert.equal(demandes.enCours().bloc, demandes.question());
  demandes.accord({ tourId: 't3', talkId: 'c1', demande: { ...COMMANDE, id: 'q3' } });
  assert.deepEqual([page.question().querySelector('.interroge-compte').textContent, racine.hidden], ['1 sur 2', true]);
  // Ce que vous ouvrez vous-même passe devant, puis elle revient.
  duClic(page);
  assert.equal(page.question().getAttribute('aria-label'), 'Remettre ?');
  demandes.retirer('remise');
  assert.equal(page.question().getAttribute('aria-label'), 'Continuer ?');
  demandes.accord({ tourId: 't2' });
  assert.deepEqual([racine.hidden, page.question()], [false, null]);
  assert.deepEqual(annonces.map(([nom]) => nom), ['Autoriser cette commande ?', 'Continuer ?', 'Remettre ?', 'Continuer ?', 'Autoriser cette commande ?']);
});

test('une autre conversation, puis retour : la question garde ce qui y est écrit ; elle n’entend de nouveau qu’une fois vue', async t => {
  let ecran = 'c1';
  const page = laPage(t, { ecran: () => ecran });
  void page.demandes.demander({ request: REMARQUES, tourId: 't1', talkId: 'c1' });
  await attendre();
  page.question().querySelector('textarea').value = 'La lune plus haute.';
  ecran = 'c2';
  page.demandes.suivre();
  assert.deepEqual([page.question(), page.cadre.dataset.question, page.demandes.enCours()], [null, undefined, null]);
  page.vue();
  ecran = 'c1';
  page.demandes.suivre();
  assert.equal(page.question().querySelector('textarea').value, 'La lune plus haute.');
  page.question().focus();
  page.taper('Escape');
  assert.notEqual(page.question(), null);
  page.vue();
  page.taper('Escape');
  await attendre();
  assert.equal(page.question(), null);
});

test('une dictée en cours finit avant que la question prenne la place ; dicter sa réponse ne la retire pas', t => {
  const page = laPage(t);
  page.dicter(true);
  page.demandes.accord({ tourId: 't9', talkId: 'c1', demande: CONTINUER });
  assert.deepEqual([page.question(), page.demandes.enCours()], [null, null]);
  // Une autorisation, elle, ne prend rien à la saisie.
  page.demandes.accord({ tourId: 't8', talkId: 'c1', demande: COMMANDE });
  page.dicter(false);
  page.demandes.suivre();
  assert.equal(page.question().getAttribute('aria-label'), 'Continuer ?');
  page.dicter(true);
  page.demandes.suivre();
  assert.equal(page.question().getAttribute('aria-label'), 'Continuer ?');
});

const SOURCE = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
/** Une fonction de app.js, telle quelle. */
const fonction = nom => {
  const debut = SOURCE.search(new RegExp(`^(?:async )?function ${nom}\\(`, 'm'));
  assert.ok(debut >= 0, nom);
  return SOURCE.slice(debut, SOURCE.indexOf('\n}\n', debut) + 3);
};
/** L'envoi de la page, une question à la place de la saisie ; `fait` : tout ce qui part, dans l'ordre. */
function lEnvoi({ entend = true, mots = true, sousAgent = null, refus = null, images = [], fond = false } = {}) {
  const fait = [],
    prompt = { value: 'Finis 2025', focus() {} },
    question = { saisie: { mots }, entend: () => entend, occuper: oui => fait.push(['occupée', oui]), enMots: () => fait.push(['répondue']) },
    vue = { ouverte: () => Boolean(sousAgent), envoyer: async texte => (fait.push(['au sous-agent', texte]), sousAgent === 'prend' && (prompt.value = ''), true) },
    state = { demarree: true, conversationId: 'A', view: 'chat', images, videos: [], demandes: { enCours: () => ({ demande: { kind: 'continuer', fond } }), question: () => question }, vueSousAgent: vue, arrivees: { ajouter: () => fait.push(['attend']) }, turns: new Map([['A', { atServer: true, controller: new AbortController() }]]) },
    contexte = vm.createContext({
      state,
      Boolean,
      $: id => ({ prompt, send: { disabled: true } })[id],
      turnOf: id => state.turns.get(id),
      holderOf: () => state,
      answering: () => true,
      thinkingLevel: () => 'auto',
      updateControls() {},
      remettreDansLaSaisie: (_, { text }) => (prompt.value = text),
      notice: dit => fait.push(['dit', dit]),
      api: async (route, corps) => {
        fait.push([route, corps.message.content]);
        if (refus) throw new Error(refus);
        return { json: async () => ({ enAttente: { id: 7 } }) };
      },
    });
  for (const nom of ['peutAttendre', 'reponseQuiPrend', 'repondreEnMots', 'mettreEnAttente', 'sendMessage']) vm.runInContext(fonction(nom), contexte);
  return { fait, prompt, state, envoyer: async () => (await contexte.sendMessage({ preventDefault() {} }), await attendre()) };
}

test('vos mots répondent : ils attendent d’abord au serveur, puis la question reçoit sa réponse', async () => {
  const { fait, prompt, envoyer } = lEnvoi();
  await envoyer();
  assert.deepEqual([fait, prompt.value], [[['occupée', true], ['tours', 'Finis 2025'], ['attend'], ['répondue']], '']);
  // Refusés par le serveur, ils sont de nouveau dans la case, et la question attend toujours.
  const refuse = lEnvoi({ refus: 'Moodix ne répond pas.' });
  await refuse.envoyer();
  assert.deepEqual([refuse.fait, refuse.prompt.value], [[['occupée', true], ['tours', 'Finis 2025'], ['dit', 'Moodix ne répond pas.'], ['occupée', false]], 'Finis 2025']);
  const vide = lEnvoi();
  vide.prompt.value = '  ';
  await vide.envoyer();
  assert.deepEqual(vide.fait, []);
});

test('Entrée tapée quand la question arrive : le message attend, comme avant elle, et ne lui répond pas', async () => {
  const { fait, envoyer } = lEnvoi({ entend: false });
  await envoyer();
  assert.deepEqual(fait, [['tours', 'Finis 2025'], ['attend']]);
  // Avec une image jointe, il ne partait pas : il ne part pas davantage.
  const jointe = lEnvoi({ entend: false, images: [{}] });
  await jointe.envoyer();
  assert.deepEqual([jointe.fait, jointe.prompt.value], [[], 'Finis 2025']);
});

test('vos mots partent seuls : ce qui est joint reste dans la saisie, pour le message d’après', async () => {
  const image = {},
    { fait, state, envoyer } = lEnvoi({ images: [image] });
  await envoyer();
  assert.deepEqual([fait.at(-1), state.images], [['répondue'], [image]]);
});

test('dans la vue d’un sous-agent, vos mots sont pour lui ; qu’il ne peut pas prendre, ils ne répondent à rien', async () => {
  const pris = lEnvoi({ sousAgent: 'prend' });
  await pris.envoyer();
  assert.deepEqual(pris.fait, [['occupée', true], ['au sous-agent', 'Finis 2025'], ['répondue']]);
  const fini = lEnvoi({ sousAgent: 'a fini' });
  await fini.envoyer();
  assert.deepEqual([fini.fait, fini.prompt.value], [[['occupée', true], ['au sous-agent', 'Finis 2025'], ['occupée', false]], 'Finis 2025']);
});

test('« Continuer ? » d’un agent en fond : vos mots sont pour Moodix et ne lui répondent pas, sauf dans sa conversation', async () => {
  const { fait, prompt, envoyer } = lEnvoi({ fond: true });
  await envoyer();
  assert.deepEqual([fait, prompt.value], [[['occupée', true], ['tours', 'Finis 2025'], ['attend'], ['occupée', false]], '']);
  const chezLui = lEnvoi({ fond: true, sousAgent: 'prend' });
  await chezLui.envoyer();
  assert.deepEqual(chezLui.fait.at(-1), ['répondue']);
});

test('les prises d’une question ont leur image : ce qui la lit dans la page se sert de noms que la page connaît', async () => {
  const debut = SOURCE.indexOf('prisesDe: async talkId => {') + 'prisesDe: '.length,
    lire = SOURCE.slice(debut, SOURCE.indexOf('\n  },\n', debut) + 4),
    contexte = { projectTakes: async () => [{ mediaType: 'image', prompt: 'Lune basse', outputs: [{ take: 3, thumbUrl: '/v/3.webp' }] }] };
  for (const [, noms, module] of SOURCE.matchAll(/^import \{([^}]+)\} from '(\.\/[^']+)';/gm))
    for (const nom of noms.split(',').map(un => un.trim()).filter(un => new RegExp(`\\b${un}\\(`).test(lire))) contexte[nom] = (await import(new URL('../public/' + module, import.meta.url)))[nom];
  const prises = await vm.runInNewContext(`(${lire})`, contexte)('c1');
  assert.deepEqual({ ...prises.get(3) }, { thumb: '/v/3.webp', media: 'image', mots: 'Lune basse' });
});
